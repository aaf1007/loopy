import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { WORK_DONE_PAGE_SIZE, type WorkGroup } from "@t3tools/client-runtime/state/work-groups";
import { resolveThreadCurrentPullRequestLink } from "@t3tools/client-runtime/thread-pull-requests";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  ProjectId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import { memo, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type ColorValue,
} from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";

import { RelativeTime } from "../../components/RelativeTime";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useProjects } from "../../state/entities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useEnvironmentsWithScope } from "../../state/session";
import {
  presentThreadLinkedPullRequests,
  resolveThreadPrBadgeAction,
  type ThreadPrPresentation,
} from "../../state/thread-pr-presentation";
import { environmentThreadShells } from "../../state/threads";
import { useProjectGroupingMode } from "../home/home-list-options";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { useThreadListActions } from "../home/useThreadListActions";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestListReviewStatus } from "../pull-requests/pullRequestList";
import { pullRequestChecksStatus, pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { STATUS_LABEL_BY_STATUS } from "../threads/thread-list-v2-items";
import { THREAD_LIST_V2_MONO_FONT } from "../threads/thread-list-v2-row-appearance";
import { resolveThreadListV2Status } from "../threads/threadListV2";
import { useOpenThreadPullRequests } from "../threads/use-open-thread-pull-requests";
import { buildWorkListItems, findWorkProjectScope, type WorkListItem } from "./workList";

export type ProjectWorkParams = {
  readonly environmentId: string;
  readonly projectId: string;
};

export const WORK_PAGE_TITLE = msg("Work", {
  $context: "page listing a project's threads by what they need",
});

const GROUP_LABELS = {
  "needs-you": msg("Needs you", { $context: "work group: threads waiting on the user" }),
  working: msg("Working", { $context: "work group" }),
  failed: msg("Failed", { $context: "work group" }),
  "ready-to-merge": msg("Ready to merge", { $context: "work group: pull request" }),
  "ready-for-review": msg("Ready for review", { $context: "work group: pull request" }),
  done: msg("Done", { $context: "work group" }),
} satisfies Record<WorkGroup, string>;

const NO_PROJECT_REFS: ReadonlyArray<ScopedProjectRef> = [];

const WorkGroupHeader = memo(function WorkGroupHeader(props: {
  readonly group: WorkGroup;
  readonly count: number;
}) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <View accessibilityRole="header" className="mb-1.5 mt-4 flex-row items-center gap-2.5 px-5">
      <Text className="text-xs font-t3-medium text-foreground-tertiary">
        {gt("{label} ({count})", { label: resolve(GROUP_LABELS[props.group]), count: props.count })}
      </Text>
      <View className="h-px flex-1 bg-border" />
    </View>
  );
});

function WorkShowMoreRow(props: { readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="mx-4 mt-2 items-center rounded-lg border border-dashed border-border py-2.5"
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text className="text-xs font-t3-medium text-foreground-muted">{gt("Show more")}</Text>
    </Pressable>
  );
}

const WorkThreadRow = memo(function WorkThreadRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly parentTitle: string | null;
  readonly isLast: boolean;
  readonly swipeable: boolean;
  readonly backgroundColor: ColorValue;
  readonly fullSwipeWidth: number;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
  readonly onSettle: (thread: EnvironmentThreadShell) => void;
  readonly onUnsettle: (thread: EnvironmentThreadShell) => void;
  readonly onOpenPullRequest: (thread: EnvironmentThreadShell, pr: ThreadPrPresentation) => void;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { thread, onOpen, onSettle, onUnsettle, onOpenPullRequest } = props;
  const threadKey = scopedThreadKey(thread.environmentId, thread.id);
  const settled = thread.settledOverride === "settled";
  const status = STATUS_LABEL_BY_STATUS[resolveThreadListV2Status(thread)];
  const statusLabel = status?.label == null ? null : resolve(status.label);
  const pr = presentThreadLinkedPullRequests(thread.pullRequests, resolve);
  const prStatus =
    pr?.state == null ? null : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }, resolve);
  const snapshot = resolveThreadCurrentPullRequestLink(thread.pullRequests)?.snapshot ?? null;
  const openSnapshot = snapshot?.state === "open" ? snapshot : null;
  const checks = openSnapshot?.checksState
    ? pullRequestChecksStatus(openSnapshot.checksState)
    : null;
  const review = openSnapshot?.reviewDecision
    ? pullRequestListReviewStatus(
        { reviewDecision: openSnapshot.reviewDecision, viewerReviewRequested: false },
        resolve,
      )
    : null;
  const parentLabel =
    props.parentTitle === null
      ? null
      : gt("in {parent}", { parent: props.parentTitle, $context: "subagent of a thread" });
  const prLabel = pr === null ? null : resolveThreadPrBadgeAction(pr, resolve).accessibilityLabel;
  const settleAction = settled
    ? {
        accessibilityLabel: gt("Un-settle {title}", { title: thread.title }),
        icon: "arrow.uturn.backward" as const,
        label: gt("Un-settle", { $context: "verb, thread action" }),
        onPress: () => onUnsettle(thread),
      }
    : {
        accessibilityLabel: gt("Settle {title}", { title: thread.title }),
        icon: "checkmark" as const,
        label: gt("Settle", { $context: "verb, thread action" }),
        onPress: () => onSettle(thread),
      };
  const accessibilityLabel = [
    thread.title,
    parentLabel,
    statusLabel,
    pr?.accessibilityLabel,
    checks === null
      ? null
      : openSnapshot?.checksState === "passing"
        ? gt("checks passing")
        : openSnapshot?.checksState === "failing"
          ? gt("checks failing")
          : gt("checks pending"),
    review?.accessibleLabel,
  ]
    .filter(Boolean)
    .join(", ");

  const content = (close: () => void) => (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityActions={[
        ...(prLabel === null ? [] : [{ name: "openPullRequest", label: prLabel }]),
        ...(props.swipeable ? [{ name: "settle", label: settleAction.label }] : []),
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "openPullRequest" && pr) onOpenPullRequest(thread, pr);
        if (event.nativeEvent.actionName === "settle") settleAction.onPress();
      }}
      onPress={() => {
        close();
        onOpen(thread);
      }}
      className="px-4"
    >
      <View
        className={cn(
          "min-h-[44px] justify-center gap-1 py-2.5",
          !props.isLast && "border-b border-border-subtle",
        )}
      >
        <View className="flex-row items-start gap-2">
          <Text
            className="min-w-0 flex-1 text-base leading-5 font-t3-medium text-foreground"
            numberOfLines={2}
          >
            {thread.title}
          </Text>
          <Text className="pt-0.5 text-xs tabular-nums text-foreground-tertiary">
            <RelativeTime timestamp={thread.updatedAt} />
          </Text>
        </View>
        {status || parentLabel !== null || pr ? (
          <View className="flex-row items-center gap-2">
            {status ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name={status.icon}
                  size={13}
                  tintColorClassName={status.iconTintClassName}
                  type="monochrome"
                  weight="semibold"
                />
                {statusLabel === null ? null : (
                  <Text className={cn("text-xs font-t3-bold", status.className)}>
                    {statusLabel}
                  </Text>
                )}
              </View>
            ) : null}
            <Text className="min-w-0 flex-1 text-xs text-foreground-tertiary" numberOfLines={1}>
              {parentLabel}
            </Text>
            {pr ? (
              <Pressable
                // Padding cancelled by negative margin grows the touch target into the row.
                className="-m-2.5 flex-row items-center gap-1 p-2.5"
                accessibilityRole="button"
                accessibilityLabel={prLabel ?? undefined}
                onPress={() => onOpenPullRequest(thread, pr)}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                {checks ? (
                  <SymbolView name={checks.icon} size={12} tintColorClassName={checks.tint} />
                ) : null}
                {review ? (
                  <SymbolView name={review.icon} size={12} tintColorClassName={review.tint} />
                ) : null}
                <SymbolView
                  name={
                    pr.kind === "stack"
                      ? PullRequestGlyph.stack
                      : (prStatus?.icon ?? PullRequestGlyph.pullRequest)
                  }
                  size={12}
                  tintColorClassName={prStatus?.tint ?? "accent-icon-muted"}
                />
                <Text
                  className={cn("text-xs", pr.textClassName)}
                  style={{ fontFamily: THREAD_LIST_V2_MONO_FONT }}
                >
                  {pr.label}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </RowPressable>
  );

  if (!props.swipeable) return content(() => undefined);
  return (
    <ThreadSwipeable
      threadKey={threadKey}
      resetKey={`${threadKey}:${thread.settledAt}:${thread.unsettledAt}`}
      backgroundColor={props.backgroundColor}
      fullSwipeAction="primary"
      fullSwipeWidth={props.fullSwipeWidth}
      secondaryAction={null}
      onDelete={() => undefined}
      onSwipeableClose={props.onSwipeableClose}
      onSwipeableWillOpen={props.onSwipeableWillOpen}
      primaryAction={settleAction}
      threadTitle={thread.title}
    >
      {content}
    </ThreadSwipeable>
  );
});

/** One project's threads, on every machine, grouped by what each needs next. */
export function ProjectWorkRouteScreen({ route }: StaticScreenProps<ProjectWorkParams>) {
  const gt = useGT();
  const resolve = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const screenColor =
    StyleSheet.flatten(useResolveClassNames("bg-screen"))?.backgroundColor ?? "transparent";
  const projects = useProjects();
  const projectGroupingMode = useProjectGroupingMode();
  // Unlike Home's navigation shells, these keep subagents, which Work lists under their own group.
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const { settlementEnvironmentIds } = useAtomValue(threadListEnvironmentsAtom);
  const { settleThread, unsettleThread } = useThreadListActions();
  const openThreadPullRequests = useOpenThreadPullRequests();
  const [doneLimit, setDoneLimit] = useState(WORK_DONE_PAGE_SIZE);
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const { environmentId, projectId } = route.params;
  const scope = useMemo(
    () =>
      findWorkProjectScope(
        buildHomeProjectScopes({ projects, environmentId: null, projectGroupingMode }, resolve),
        EnvironmentId.make(environmentId),
        ProjectId.make(projectId),
      ),
    [projects, projectGroupingMode, resolve, environmentId, projectId],
  );
  const operableEnvironmentIds = useEnvironmentsWithScope(
    scope?.projectRefs ?? NO_PROJECT_REFS,
    AuthOrchestrationOperateScope,
  );
  const items = useMemo(
    () =>
      scope === null
        ? []
        : buildWorkListItems({ threads, projectRefs: scope.projectRefs, doneLimit }),
    [scope, threads, doneLimit],
  );

  const openThread = (thread: EnvironmentThreadShell) =>
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(thread.environmentId),
        threadId: String(thread.id),
      }),
    );
  const settle = (thread: EnvironmentThreadShell) => void settleThread(thread);
  const unsettle = (thread: EnvironmentThreadShell) => void unsettleThread(thread);
  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) openSwipeableRef.current?.close();
    openSwipeableRef.current = methods;
  };
  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) openSwipeableRef.current = null;
  };

  const renderItem = ({ item }: { readonly item: WorkListItem }) => {
    if (item.type === "header") return <WorkGroupHeader group={item.group} count={item.count} />;
    if (item.type === "show-more") {
      return (
        <WorkShowMoreRow onPress={() => setDoneLimit((limit) => limit + WORK_DONE_PAGE_SIZE)} />
      );
    }
    const { thread } = item;
    return (
      <WorkThreadRow
        thread={thread}
        parentTitle={item.parentTitle}
        isLast={item.isLast}
        swipeable={
          item.group !== "working" &&
          settlementEnvironmentIds.has(thread.environmentId) &&
          operableEnvironmentIds.has(thread.environmentId)
        }
        backgroundColor={screenColor}
        fullSwipeWidth={windowWidth - 32}
        onOpen={openThread}
        onSettle={settle}
        onUnsettle={unsettle}
        onOpenPullRequest={openThreadPullRequests}
        onSwipeableWillOpen={handleSwipeableWillOpen}
        onSwipeableClose={handleSwipeableClose}
      />
    );
  };

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={resolve(WORK_PAGE_TITLE)}
        subtitle={scope?.title ?? null}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      <LegendList
        data={items}
        extraData={{ settlementEnvironmentIds, operableEnvironmentIds, screenColor, windowWidth }}
        renderItem={renderItem}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.type}
        estimatedItemSize={64}
        renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        onScrollBeginDrag={() => openSwipeableRef.current?.close()}
        showsVerticalScrollIndicator={false}
        style={{ flex: 1 }}
        ListEmptyComponent={
          scope === null ? (
            <EmptyState
              variant="plain"
              title={gt("Project not found")}
              detail={gt("It may be archived or removed, or its environment is not connected.")}
            />
          ) : (
            <EmptyState
              variant="plain"
              title={gt("Nothing here yet")}
              detail={gt("Threads in {project} show here, grouped by what they need.", {
                project: scope.title,
              })}
            />
          )
        }
      />
    </View>
  );
}
