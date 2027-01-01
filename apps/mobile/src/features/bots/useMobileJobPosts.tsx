import { useState } from "react";
import { MobileBriefSheet } from "./brief/MobileBriefSheet";
import { MobileRoutine } from "./brief/MobileRoutine";
import { MobileWeekdayPost } from "./brief/MobileWeekdayPost";
import { DailyControl, DailyReport } from "./MobileDailyCheck";
import { MorningControl } from "./MobileMorningPlan";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  acceptsWorkRevision,
  type BotSelection,
  type BotSummary,
  type WeekdayPlan,
  type EnvironmentId,
  type FixOrigin,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Keyboard, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { newTaskComposerDraftsAtom } from "../../state/use-composer-drafts";
import { useOpenMobileHome } from "../home/BotHomes";
import { useMobileBots } from "../threads/MobileBots";
import { useOpenLinkedThread } from "../threads/useOpenLinkedThread";
import { isDraftThreadRoute, type NewTaskDraftRouteParams } from "../threads/thread-route-state";
import { MobileTeamPost } from "./MobileTeamPost";
import { useMobileLead } from "./MobileLead";
import { orderJobPosts, type MobileJobPost } from "./mobileJobTimeline";
import { MobileProofCard } from "./proof/MobileProofCard";
import { MobileRepairCard } from "./proof/MobileRepairCard";
import { useMobileJobFeed } from "./useMobileJobFeed";

function useJobReturn(environmentId: EnvironmentId, origin: FixOrigin | undefined) {
  const gt = useGT();
  const navigation = useNavigation();
  const openThread = useOpenLinkedThread();
  const openHome = useOpenMobileHome(environmentId);
  const directory = useMobileBots(environmentId, origin?.kind === "home");
  const bot =
    origin?.kind === "home" && directory.isSuccess
      ? directory.data?.bots.find(
          (candidate) =>
            candidate.id === origin.id && acceptsWorkRevision(candidate, origin.revision),
        )
      : undefined;
  const goBack = () => {
    if (!origin) return;
    if (origin.kind === "thread") return openThread(scopeThreadRef(environmentId, origin.threadId));
    if (bot?.homeThreadId) return openThread(scopeThreadRef(environmentId, bot.homeThreadId));
    if (bot) {
      const state = navigation.getState();
      const prior = state && state.routes[state.index - 1];
      const params = isDraftThreadRoute(prior)
        ? (prior?.params as { draft?: NewTaskDraftRouteParams } | undefined)?.draft
        : null;
      const id = params?.draftId;
      const draft = typeof id === "string" && appAtomRegistry.get(newTaskComposerDraftsAtom)[id];
      if (
        draft &&
        draft.bot?.home &&
        draft.bot.id === bot.id &&
        draft.project?.environmentId === environmentId &&
        params?.environmentId === environmentId &&
        draft.project.projectId === params.projectId
      ) {
        navigation.dispatch(StackActions.pop());
        return;
      }
      return void openHome(bot);
    }
    Dialog.alert(
      gt("Original chat unavailable"),
      origin.kind === "draft"
        ? gt("Open the draft on the device where you started it.")
        : gt("Check this host and your access to the bot."),
    );
  };
  return { goBack, homeName: bot?.name };
}

export function useMobileJobPosts({
  environmentId,
  thread,
  home,
  enabled,
}: {
  environmentId: EnvironmentId;
  thread: EnvironmentThreadShell | null;
  home: BotSelection | undefined;
  enabled: boolean;
}) {
  const gt = useGT();
  const focused = useIsFocused();
  const threadId = thread?.id ?? null;
  const lead = useMobileLead(environmentId, thread);
  const leadRevision = lead && lead.threadId === threadId ? lead.revision : null;
  const feed = useMobileJobFeed({
    environmentId,
    threadId,
    home,
    leadRevision,
    activeLeadRevision: lead?.completed ? null : leadRevision,
    enabled:
      enabled &&
      focused &&
      (!thread ||
        (thread.archivedAt == null &&
          thread.deletedAt == null &&
          thread.environmentId === environmentId)),
  });
  const worker = threadId
    ? feed.items.find(({ job }) => job.phase !== "restricted" && job.threadId === threadId)?.job
    : undefined;
  const origin =
    worker && worker.phase !== "restricted"
      ? worker.origin
      : threadId
        ? feed.results.find(({ job }) => job.threadId === threadId)?.job.origin
        : undefined;
  const { goBack, homeName } = useJobReturn(environmentId, origin);
  const open = useOpenLinkedThread();
  const common = {
    environmentId,
    threadId,
    label: feed.label,
    onOpenThread: (id: ThreadId) => open(scopeThreadRef(environmentId, id)),
    onReturn: goBack,
    homeName,
  };
  const posts: MobileJobPost[] = [];
  const [review, setReview] = useState<{
    environmentId: EnvironmentId;
    bot: BotSummary;
    plan: WeekdayPlan;
  } | null>(null);
  for (const item of feed.team) {
    const id = "team:" + (item.phase === "restricted" ? item.id : item.request.id);
    posts.push({
      id,
      createdAt: item.createdAt,
      workerRun: null,
      content: (
        <MobileTeamPost
          key={id}
          environmentId={environmentId}
          item={item}
          onRefresh={feed.refreshTeam}
        />
      ),
    });
  }
  const weekday = feed.weekday;
  if (weekday?.brief?.plan.state === "active" && weekday.brief.receipt) {
    const { plan, receipt } = weekday.brief;
    const id = `weekday:${plan.version}:${receipt.dueAt}`;
    posts.push({
      id,
      createdAt: receipt.dueAt,
      workerRun: null,
      content: (
        <View className="my-2 w-full" key={id}>
          <MobileWeekdayPost
            environmentId={environmentId}
            brief={weekday.brief}
            onRefresh={feed.refreshWeekday}
            onReview={() => {
              Keyboard.dismiss();
              setReview({ environmentId, bot: weekday.bot, plan });
            }}
          />
        </View>
      ),
    });
  }
  if (feed.daily?.kind === "watch" && feed.daily.report) {
    const { report, plan } = feed.daily;
    const id = `daily:${plan.id}:${report.deliveredAt}`;
    posts.push({
      id,
      createdAt: report.deliveredAt,
      workerRun: null,
      content: (
        <View className="my-2 w-full" key={id}>
          <DailyReport
            environmentId={environmentId}
            report={report}
            plan={plan}
            onOpenThread={common.onOpenThread}
            onRefresh={feed.refreshDaily}
          />
        </View>
      ),
    });
  }
  for (const item of feed.items) {
    const { job } = item;
    const id = "repair:" + job.id;
    posts.push({
      id,
      createdAt: job.createdAt,
      workerRun: job.phase !== "restricted" && job.threadId === threadId ? job.runId : null,
      content: (
        <View className="my-2 w-full" key={id}>
          <MobileRepairCard {...common} item={item} onRefresh={feed.refreshRepairs} />
        </View>
      ),
    });
  }
  for (const result of feed.results) {
    const { job } = result;
    const id = "checkout:" + job.jobId;
    posts.push({
      id,
      createdAt: job.createdAt ?? job.updatedAt,
      workerRun: job.threadId === threadId ? job.runId : null,
      content: (
        <View className="my-2 w-full" key={id}>
          <MobileProofCard {...common} result={result} onRefresh={feed.refreshCheckouts} />
        </View>
      ),
    });
  }
  return {
    lead,
    daily:
      feed.daily || feed.morning || weekday ? (
        <>
          {weekday && (
            <MobileRoutine
              key={JSON.stringify([environmentId, weekday.bot.id, threadId])}
              environmentId={environmentId}
              host={feed.label}
              snapshot={weekday}
              onRefresh={feed.refreshWeekday}
            />
          )}
          {feed.daily ? (
            <DailyControl
              key={feed.daily.kind === "watch" ? feed.daily.plan.id : feed.daily.id}
              environmentId={environmentId}
              host={feed.label}
              snapshot={feed.daily}
              onRefresh={feed.refreshDaily}
            />
          ) : null}
          {feed.morning ? (
            <MorningControl
              key={feed.morning.plan.id}
              {...common}
              {...feed.morning}
              results={feed.results}
              onRefresh={feed.refreshMorning}
            />
          ) : null}
        </>
      ) : null,
    posts: orderJobPosts(posts, thread ? "conversation" : "draft"),
    review:
      review &&
      review.environmentId === environmentId &&
      home?.id === review.bot.id &&
      home.home &&
      threadId === review.bot.homeThreadId ? (
        <MobileBriefSheet
          environmentId={environmentId}
          bot={review.bot}
          weekday={review.plan}
          onClose={() => setReview(null)}
          onOpenThread={(id) => {
            setReview(null);
            common.onOpenThread(id);
          }}
        />
      ) : null,
    notice: feed.unavailable ? (
      <View className="mx-4 flex-row items-center gap-2">
        <Text accessibilityLiveRegion="polite" className="flex-1 text-sm text-foreground-muted">
          {gt("Reconnect to this host to check the request.")}
        </Text>
        {feed.retry ? <Button label={gt("Retry")} onPress={feed.retry} /> : null}
      </View>
    ) : null,
  };
}
