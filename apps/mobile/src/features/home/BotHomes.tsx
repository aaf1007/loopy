import { useAtomValue } from "@effect/atom-react";
import { homeJob, attentionFor, type HomeJobStatus } from "@t3tools/client-runtime/bot-jobs";
import { useEnvironmentPresentation } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { isCodingAgent, type BotSummary, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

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
import { agentProjectChats, type AgentChat, type AgentHistory } from "./agentProjectChats";
import type { HomeProfiles } from "./useHomeProfiles";
import { MobileBotAvatar } from "../threads/MobileBots";
import { resolveThreadListV2Status } from "../threads/threadListV2";

import { repeatedProjectTitles } from "../../lib/repeatedProjectTitles";
import { AgentChatRows } from "./AgentChatRows";
import { MobileAgentChats } from "./MobileAgentChats";

export function BotHomes({
  environmentId,
  label,
  groups,
  history,
  expanded,
  current,
  expand,
  open,
}: HomeProfiles & {
  history: AgentHistory;
  expanded: string | null;
  current: string | null;
  expand: (id: string | null) => void;
  open: (chat: AgentChat) => void;
}) {
  const gt = useGT();
  const [sheet, setSheet] = useState<{ id: string; startNew: boolean } | null>(null);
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
  const coding = (bot: BotSummary) => !!capabilities?.botProjectChats && isCodingAgent(bot);
  const active =
    sheet &&
    groups.flatMap((group) => group.bots).find((bot) => bot.id === sheet.id && coding(bot));
  const [all, setAll] = useState(false);
  const index = capabilities?.botProjectChats
    ? agentProjectChats(history, environmentId, host?.serverConfig?.scratchWorkspaceRoot)
    : null;
  return (
    <View className="w-full gap-1 px-3 py-1">
      {groups.map((group) => {
        const heading = group.kind
          ? [label, group.kind === "bots" ? gt("Bots") : gt("Coding agents")]
              .filter(Boolean)
              .join(" · ")
          : label;
        return (
          <View key={group.kind ?? "combined"} className="gap-1">
            {heading && (
              <Text
                textRole="label"
                className="px-2 pb-1 pt-2 font-t3-medium text-foreground-muted"
              >
                {heading}
              </Text>
            )}
            {(all ? group.bots : group.bots.slice(0, 6)).map((bot) => {
              const agent = coding(bot);
              const chats = agent ? index?.forAgent(bot.id) : undefined;
              const showing = bot.id === expanded && agent;
              const showSheet = (startNew: boolean) => setSheet({ id: bot.id, startNew });
              return (
                <View key={bot.id}>
                  <BotHomeRow
                    environmentId={environmentId}
                    bot={bot}
                    job={homeJob(bot, visibility)?.status}
                    coding={agent}
                    chats={chats}
                    expanded={showing}
                    onPress={() => {
                      expand(!agent || showing ? null : bot.id);
                      if (!agent) void launch(bot);
                      else if (!chats?.length && !showing) showSheet(false);
                    }}
                  />
                  {showing && chats && (
                    <AgentChatRows
                      agentName={bot.name}
                      chats={chats}
                      repeated={repeatedProjectTitles(index?.projects ?? [])}
                      current={current}
                      open={open}
                      hasHome={!!bot.homeThreadId}
                      showAll={() => showSheet(false)}
                      start={bot.enabled ? () => showSheet(true) : undefined}
                    />
                  )}
                </View>
              );
            })}
          </View>
        );
      })}
      {groups.some((group) => group.bots.length > 6) && (
        <Pressable
          accessibilityRole="button"
          className="min-h-[44px] android:min-h-[48px] justify-center px-3 active:bg-foreground/5"
          onPress={() => setAll(!all)}
        >
          <Text textRole="label" className="text-foreground-muted">
            {all ? gt("Show less") : gt("Show more")}
          </Text>
        </Pressable>
      )}
      {active && (
        <MobileAgentChats
          environmentId={environmentId}
          bot={active}
          host={label}
          scratchRoot={host?.serverConfig?.scratchWorkspaceRoot}
          startNew={sheet.startNew}
          close={() => setSheet(null)}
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

function BotHomeRow({
  expanded,
  coding,
  chats,
  environmentId,
  bot,
  job,
  onPress,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: BotSummary;
  readonly expanded: boolean;
  readonly coding: boolean;
  readonly chats: readonly AgentChat[] | undefined;
  readonly job: HomeJobStatus | undefined;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const home = useThreadShell(
    bot.homeThreadId ? scopeThreadRef(environmentId, bot.homeThreadId) : null,
  );
  const states = new Set(
    chats?.map((chat) => (chat.thread ? resolveThreadListV2Status(chat.thread) : "ready")),
  );
  if (home) states.add(resolveThreadListV2Status(home));
  const mark =
    attentionFor(job) ||
    states.has("approval") ||
    states.has("input") ||
    states.has("request") ||
    states.has("limited") ||
    states.has("failed")
      ? {
          label: gt("Needs you", { $context: "bot Home status: it waits on the user" }),
          className: "bg-warning-foreground",
        }
      : job === "working" || job === "briefReading" || states.has("working")
        ? { label: gt("Working"), className: "bg-adaptive-sky-600-400" }
        : job === "briefReady"
          ? { label: gt("Morning brief"), className: "bg-adaptive-sky-600-400" }
          : null;
  const detail =
    mark?.label ??
    (chats?.length
      ? gt("{count, plural, one {{count} chat} other {{count} chats}}", { count: chats.length })
      : home
        ? gt("Continue chatting")
        : coding
          ? gt("Coding agent")
          : gt("Start a conversation"));
  const open = coding
    ? `${gt("Open chat")}, ${bot.name}`
    : gt("Open {name} at Home", { name: bot.name });
  return (
    <Pressable
      accessibilityState={coding ? { expanded } : undefined}
      className={cn(
        "min-h-16 flex-row items-center gap-3 rounded-2xl px-2.5 py-2 active:bg-foreground/5",
        expanded && "bg-foreground/10",
      )}
      accessibilityRole="button"
      accessibilityLabel={`${open}, ${detail}`}
      onPress={onPress}
    >
      <MobileBotAvatar bot={bot} size={36} />
      <View className="flex-1 gap-0.5">
        <Text textRole="body" numberOfLines={1} className="font-t3-medium">
          {bot.name}
        </Text>
        <Text textRole="footnote" numberOfLines={1} className="text-foreground-muted">
          {detail}
        </Text>
      </View>
      {mark && <View className={cn("h-1.5 w-1.5 shrink-0 rounded-full", mark.className)} />}
    </Pressable>
  );
}
