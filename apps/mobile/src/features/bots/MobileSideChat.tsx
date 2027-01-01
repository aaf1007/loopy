import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  assignmentFollowUp,
  assignmentResult,
  assignmentTarget,
  assignmentText,
  sideExchangeStatus,
} from "@t3tools/client-runtime/assignment-chat";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  assignmentChatKey,
  sideExcerpt,
  type AssignmentChat,
  type EnvironmentId,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
  type SideSnapshot,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View, type ScrollViewInstance } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { SideReview } from "./SideReview";
import { SideComposer } from "./SideComposer";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig, useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { environmentThreadDetails, threadFamilies } from "../../state/threads";
import { MobileAssignmentAvatar, useMobileBots } from "../threads/MobileBots";
import { resolveSubagentRowPresentation } from "../threads/threadAgentsPresentation";

type SideRoute = ScopedThreadRef & Pick<AssignmentChat, "taskId"> & { assignmentKey: string };

function sideRoute(environmentId: EnvironmentId, target: AssignmentChat): SideRoute {
  return {
    environmentId,
    threadId: target.threadId,
    taskId: target.taskId,
    assignmentKey: assignmentChatKey(target),
  };
}

function useSideAccess(environmentId: EnvironmentId) {
  const config = useEnvironmentServerConfig(environmentId);
  const allowed = useAtomValue(serverEnvironment.botsSidePost.permissionAtom(environmentId));
  const live = useAtomValue(environmentShell.statusAtom(environmentId)) === "live";
  return { live, available: allowed && !!config?.environment.capabilities.botSideChats };
}

export function SideChatButton({
  environmentId,
  task,
}: {
  environmentId: EnvironmentId;
  task: Parameters<typeof assignmentTarget>[0] & Pick<OrchestrationV2Subagent, "title">;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { available, live } = useSideAccess(environmentId);
  const target = assignmentTarget(task);
  if (!available || !target) return null;
  const name = target.assignment.member?.name ?? gt("Subagent");
  return (
    <IconButton
      fullTouchTarget
      icon="text.bubble"
      disabled={!live}
      accessibilityLabel={[
        gt("Side chat with {name}", { name }),
        task.title?.trim(),
        !live && gt("Offline"),
      ]
        .filter(Boolean)
        .join(" · ")}
      tintColorClassName="accent-adaptive-sky-600-400"
      onPress={() => navigation.navigate("ThreadSideChat", sideRoute(environmentId, target))}
    />
  );
}

export function MobileSideChatSheet({ route: { params } }: StaticScreenProps<SideRoute>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, threadId, taskId, assignmentKey } = params;
  const ref = scopeThreadRef(environmentId, threadId);
  const parent = useQuietThreadShell(ref);
  const { live, available } = useSideAccess(environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the parent projection live while the sheet covers the chat
  useEffect(
    () => threadFamilies.mount(appAtomRegistry, environmentId, threadId),
    [environmentId, threadId],
  );
  const task = useAtomValue(environmentThreadDetails.threadAtom(ref), (detail) =>
    detail?.projection.subagents.find((agent) => agent.id === taskId),
  );
  const link = task && assignmentTarget(task);
  const target =
    available &&
    live &&
    link &&
    link.threadId === threadId &&
    parent?.projectId === link.assignment.projectId &&
    parent.bot?.id === link.assignment.lead.id &&
    assignmentChatKey(link) === assignmentKey
      ? link
      : null;
  const feed = useEnvironmentQuery(
    target ? serverEnvironment.botsSideFeed({ environmentId, input: target }) : null,
  );
  const name = target?.assignment.member?.name ?? gt("Subagent");
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader
        title={target ? gt("Side chat with {name}", { name }) : gt("Side chat")}
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        {target && task && feed.isSuccess && feed.data ? (
          <Conversation
            key={JSON.stringify([environmentId, assignmentKey])}
            environmentId={environmentId}
            task={task}
            target={target}
            feed={feed.data}
          />
        ) : (
          <View className="flex-1 items-center justify-center px-6">
            <Text className="text-center text-foreground-muted">
              {!live
                ? gt("Offline")
                : target && feed.isPending
                  ? gt("Loading…")
                  : gt("Bot unavailable")}
            </Text>
          </View>
        )}
      </ScreenContent>
    </View>
  );
}

function Conversation({
  environmentId,
  task,
  target,
  feed,
}: {
  environmentId: EnvironmentId;
  task: OrchestrationV2Subagent;
  target: AssignmentChat;
  feed: SideSnapshot;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const navigation = useNavigation();
  const tasks = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, target.threadId)),
    (detail) => detail?.projection.subagents,
  );

  const insets = useSafeAreaInsets();
  const header = useBarOverlap();
  const keyboard = useKeyboardState((state) => state.isVisible);
  const log = useRef<ScrollViewInstance>(null);
  const following = useRef(true);
  const scrollToLatest = () => {
    if (following.current && feed.messages.length) log.current?.scrollToEnd({ animated: false });
  };
  const project = useProject(scopeProjectRef(environmentId, target.assignment.projectId));
  const row = resolveSubagentRowPresentation(task, false, resolve);
  const archived = !!task.botResultBlocked || feed.access.mode === "archived";
  const canShare = useAtomValue(serverEnvironment.botsSideShare.permissionAtom(environmentId));
  const { data, isSuccess } = useMobileBots(environmentId);
  const lead =
    isSuccess && data?.bots.find((bot) => bot.id === target.assignment.lead.id && bot.enabled);
  const parent = useQuietThreadShell(scopeThreadRef(environmentId, target.threadId));
  const [review, setReview] = useState<string | null>(null);
  const mayShare = !!lead && canShare && !archived && !!parent?.title && !!project?.title;
  const selection =
    review && feed.messages.find((message) => message.id === review && !message.shared);
  const excerpt = selection && sideExcerpt(selection);
  if (mayShare && selection && excerpt) {
    return (
      <SideReview
        key={selection.id}
        environmentId={environmentId}
        target={target}
        id={selection.id}
        initial={excerpt}
        lead={lead.name}
        destination={`${project.title} · ${parent.title}`}
        close={() => setReview(null)}
      />
    );
  }
  const opening = assignmentText(task.prompt) || task.title || row.title;
  const result = assignmentResult(task, feed);
  return (
    <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
      <View style={{ marginTop: header }} className="flex-row items-center gap-3 px-5 pb-1 pt-3">
        <MobileAssignmentAvatar environmentId={environmentId} assignment={target.assignment}>
          <View className="h-2 w-2 rounded-full bg-subtle-strong" />
        </MobileAssignmentAvatar>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={2} className="font-t3-medium text-foreground">
            {[project?.title, row.assignmentTitle ?? row.title].filter(Boolean).join(" · ")}
          </Text>
          <Text className="text-xs text-foreground-muted">
            {archived ? gt("Archived") : row.statusLabel}
          </Text>
        </View>
      </View>
      <ScrollView
        className="flex-1"
        ref={log}
        onScroll={({ nativeEvent: e }) => {
          following.current =
            e.contentSize.height - e.layoutMeasurement.height - e.contentOffset.y < 48;
        }}
        onContentSizeChange={scrollToLatest}
        onLayout={scrollToLatest}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-3 px-5 py-3"
      >
        <Bubble
          text={
            task.botPause && !feed.messages.length
              ? gt("I’m paused. My assignment was “{task}”", { task: opening })
              : opening
          }
        />
        {result && (
          <View className="gap-2">
            <Text className="text-xs text-foreground-muted">{gt("Result")}</Text>
            <Bubble text={result} />
          </View>
        )}
        {feed.messages.map((message) => {
          const status = sideExchangeStatus(message, resolve);
          const next = tasks && assignmentFollowUp(target, message, tasks);
          const link = next && assignmentTarget(next);
          return (
            <View key={message.id} className="gap-2">
              <Bubble
                mine
                text={
                  message.action === "guide" && message.text === "Check another edge case"
                    ? gt("Check another edge case")
                    : message.text
                }
              />
              {status && <Text className="text-xs text-foreground-muted">{status}</Text>}
              {message.reply && "text" in message.reply ? (
                <Bubble text={message.reply.text} />
              ) : null}
              {mayShare &&
                sideExcerpt(message) &&
                (message.shared ? (
                  <Text className="text-xs text-foreground-muted">
                    {gt("Shared with {name}", { name: lead.name })}
                  </Text>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    className="min-h-[48px] justify-center self-start active:opacity-60"
                    onPress={() => setReview(message.id)}
                  >
                    <Text className="font-t3-medium text-sm text-adaptive-sky-600-400">
                      {gt("Share with {name}", { name: lead.name })}
                    </Text>
                  </Pressable>
                ))}
              {next && link && (
                <Pressable
                  accessibilityRole="button"
                  className="min-h-[48px] justify-center self-start active:opacity-60"
                  onPress={() =>
                    navigation.dispatch(
                      StackActions.push("ThreadSideChat", sideRoute(environmentId, link)),
                    )
                  }
                >
                  <Text className="font-t3-medium text-sm text-adaptive-sky-600-400">
                    {gt("Open follow-up")} ·{" "}
                    {resolveSubagentRowPresentation(next, false, resolve).statusLabel}
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </ScrollView>
      <View style={{ paddingBottom: keyboard ? 8 : Math.max(insets.bottom, 12) }}>
        {!archived && (
          <SideComposer
            environmentId={environmentId}
            target={target}
            feed={feed}
            pausedRunId={task.botPause?.runId}
            completed={task.status === "completed"}
            hasResult={!!result}
            onSend={() => {
              following.current = true;
              scrollToLatest();
            }}
          />
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

function Bubble({ text, mine }: { text: string; mine?: boolean }) {
  return (
    <View
      className={
        mine
          ? "max-w-[88%] self-end rounded-2xl rounded-br bg-subtle-strong px-4 py-3"
          : "max-w-[88%] self-start rounded-2xl rounded-bl bg-subtle px-4 py-3"
      }
    >
      <Text selectable className="text-base text-foreground">
        {text}
      </Text>
    </View>
  );
}
