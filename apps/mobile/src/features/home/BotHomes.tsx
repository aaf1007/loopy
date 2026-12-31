import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { mobilePreferencesAtom } from "../../state/preferences";
import {
  botGroups,
  homeJob,
  attentionFor,
  type HomeJobStatus,
} from "@t3tools/client-runtime/bot-jobs";
import { useEnvironmentPresentation } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { isCodingAgent, type BotSummary, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import { useThreadShell } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  createNewTaskDraft,
  newTaskComposerDraftsAtom,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { MobileBotAvatar, useMobileBots } from "../threads/MobileBots";
import { resolveThreadListV2Status } from "../threads/threadListV2";

import { MobileAgentChats, type MobileAgentHistory } from "./MobileAgentChats";

export function BotHomes({
  history,
  environmentId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly history: MobileAgentHistory;
  readonly label?: string | undefined;
}) {
  const gt = useGT();
  const { data, supportsHome, available, error } = useMobileBots(environmentId);
  const [selected, setSelected] = useState<string | null>(null);
  const launch = useOpenMobileHome(environmentId);
  const { presentation: host } = useEnvironmentPresentation(environmentId);
  const capabilities =
    host?.connection.phase === "connected" && host.entry.enabled
      ? host.serverConfig?.environment.capabilities
      : null;
  const visibility = {
    weekday:
      useAtomValue(serverEnvironment.botsWeekdayChange.permissionAtom(environmentId)) &&
      !!capabilities?.botWeekdayBrief,
    repairs:
      useAtomValue(serverEnvironment.repairAction.permissionAtom(environmentId)) &&
      !!capabilities?.projectRepairs,
    demo:
      useAtomValue(serverEnvironment.privateFixAction.permissionAtom(environmentId)) &&
      !!capabilities?.privateFixes,
    daily:
      useAtomValue(serverEnvironment.watchProjectAction.permissionAtom(environmentId)) &&
      !!capabilities?.projectWatches,
  };
  const display = useAtomValue(mobilePreferencesAtom, (prefs) =>
    AsyncResult.isSuccess(prefs) ? (prefs.value.botSidebar ?? "combined") : "combined",
  );
  const coding = (bot: BotSummary) => !!capabilities?.botProjectChats && isCodingAgent(bot);
  const bots = data?.bots.filter(
    (bot) =>
      bot.homeThreadId || (bot.enabled && (coding(bot) || (supportsHome && bot.kind !== "coding"))),
  );
  const groups = botGroups(bots ?? [], display);
  if (!groups.length) return null;
  const active = available && !error && bots?.find((bot) => bot.id === selected && coding(bot));
  return (
    <View className="w-full">
      {groups.map((group) => (
        <ScrollView
          key={group.kind ?? "combined"}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 18,
            paddingBottom: 6,
          }}
        >
          <Text textRole="label" className="font-t3-medium text-foreground-muted">
            {group.kind
              ? [label, group.kind === "bots" ? gt("Bots") : gt("Coding agents")]
                  .filter(Boolean)
                  .join(" · ")
              : (label ?? gt("Bots and coding agents"))}
          </Text>
          {group.bots.map((bot) => (
            <BotHomeChip
              key={bot.id}
              environmentId={environmentId}
              bot={bot}
              job={homeJob(bot, visibility)?.status}
              coding={coding(bot)}
              onPress={() => (coding(bot) ? setSelected(bot.id) : void launch(bot))}
            />
          ))}
        </ScrollView>
      ))}
      {active && (
        <MobileAgentChats
          environmentId={environmentId}
          bot={active}
          host={label}
          scratchRoot={host?.serverConfig?.scratchWorkspaceRoot}
          history={history}
          close={() => setSelected(null)}
        />
      )}
    </View>
  );
}

export function useOpenMobileHome(environmentId: EnvironmentId) {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const pending = useRef<{ id: string } | null>(null);
  const activeRoute = () => {
    const state = navigation.getState();
    return state?.routes[state.index];
  };
  const open = async (bot: BotSummary, attempt: { id: string }) => {
    const start = activeRoute();
    if (bot.homeThreadId) {
      selectDetail({ name: "Thread", params: { environmentId, threadId: bot.homeThreadId } });
      return;
    }
    const result = await openScratch({ environmentId, input: {} });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        Dialog.alert(
          gt("Could not open Home"),
          gt("This machine cannot start threads without a project."),
        );
      }
      return;
    }
    await waitForComposerDraftsLoaded();
    const route = activeRoute();
    if (pending.current !== attempt || route?.key !== start?.key || route?.params !== start?.params)
      return;
    const projectId = result.value.id;
    const drafts = appAtomRegistry.get(newTaskComposerDraftsAtom);
    const existing = Object.keys(drafts).find((key) => {
      const draft = drafts[key];
      return (
        draft?.project?.environmentId === environmentId &&
        draft.project.projectId === projectId &&
        draft.bot?.home &&
        draft.bot.id === bot.id
      );
    });
    const draftId = existing ?? createNewTaskDraft({ environmentId, projectId });
    if (!existing) {
      updateComposerDraftSettings(draftId, {
        bot: { id: bot.id, home: true },
        ...(bot.modelSelection ? { modelSelection: bot.modelSelection } : {}),
      });
    }
    selectDetail({
      name: "Thread",
      params: { draft: { environmentId, projectId, draftId, title: bot.name } },
    });
  };
  const launch = async (bot: BotSummary) => {
    if (pending.current?.id === bot.id) return;
    const attempt = { id: bot.id };
    pending.current = attempt;
    try {
      await open(bot, attempt);
    } catch {
      if (pending.current === attempt)
        Dialog.alert(gt("Could not open Home"), gt("Drafts could not be loaded."));
    }
    if (pending.current === attempt) pending.current = null;
  };
  return launch;
}

function BotHomeChip({
  coding,
  environmentId,
  bot,
  job,
  onPress,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: BotSummary;
  readonly coding: boolean;
  readonly job: HomeJobStatus | undefined;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const home = useThreadShell(
    bot.homeThreadId ? scopeThreadRef(environmentId, bot.homeThreadId) : null,
  );
  const status = home ? resolveThreadListV2Status(home) : "ready";
  const mark =
    attentionFor(job) ||
    status === "approval" ||
    status === "input" ||
    status === "request" ||
    status === "limited" ||
    status === "failed"
      ? {
          label: gt("Needs you", { $context: "bot Home status: it waits on the user" }),
          className: "bg-warning-foreground",
        }
      : job === "working" || job === "briefReading" || status === "working"
        ? { label: gt("Working"), className: "bg-adaptive-sky-600-400" }
        : job === "briefReady"
          ? { label: gt("Morning brief"), className: "bg-adaptive-sky-600-400" }
          : null;
  const open = coding
    ? `${gt("Open chat")}, ${bot.name}`
    : gt("Open {name} at Home", { name: bot.name });
  return (
    <Pressable
      className="min-h-[44px] max-w-48 flex-row items-center gap-2 rounded-xl px-1.5 active:bg-foreground/5 android:min-h-[48px]"
      accessibilityRole="button"
      accessibilityLabel={mark ? `${open}, ${mark.label}` : open}
      onPress={onPress}
    >
      <MobileBotAvatar bot={bot} size={27} />
      <Text textRole="footnote" numberOfLines={1} className="shrink font-t3-medium">
        {bot.name}
      </Text>
      {mark && <View className={cn("h-1.5 w-1.5 shrink-0 rounded-full", mark.className)} />}
    </Pressable>
  );
}
