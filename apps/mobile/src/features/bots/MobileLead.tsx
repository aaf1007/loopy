import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  createThreadLeadAtoms,
  leadSources,
  readLeadAttention,
  leadWorkPriority,
  leadWorkStatus,
  needsWorkerAttention,
  workerStatus,
} from "@t3tools/client-runtime/state/threadLeads";
import {
  AuthOrchestrationReadScope,
  type ScopedThreadRef,
  type ThreadLead,
  type ThreadId,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useMemo } from "react";
import { Atom } from "effect/reactivity";
import { Keyboard, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  useProject,
  useEnvironmentServerConfig,
  useQuietThreadShell,
  useVisibleThreadShells,
} from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { environmentShell } from "../../state/shell";
import { environmentThreadShells, threadFamilies } from "../../state/threads";
import { useOpenLinkedThread } from "../threads/useOpenLinkedThread";
import { useOpenThreadInspector } from "../threads/thread-inspector-navigation";

const threadLeads = createThreadLeadAtoms(connectionAtomRuntime);

export function useMobileLead(environmentId: EnvironmentId, thread: EnvironmentThreadShell | null) {
  const config = useEnvironmentServerConfig(environmentId);
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  const live = useAtomValue(environmentShell.statusAtom(environmentId)) === "live";
  const ready =
    live &&
    permitted &&
    config?.environment.capabilities.threadLeads &&
    project &&
    project.archivedAt == null &&
    thread &&
    thread.environmentId === environmentId &&
    !thread.bot?.home &&
    thread.archivedAt == null &&
    thread.deletedAt == null;
  const query = useEnvironmentQuery(
    ready ? threadLeads.directory({ environmentId, input: {} }) : null,
  );
  if (!ready || !thread || !query.isSuccess) return null;
  return (
    query.data?.leads.find(
      (lead) =>
        lead.projectId === thread.projectId &&
        (lead.threadId === thread.id || lead.linkedThreadIds.includes(thread.id)),
    ) ?? null
  );
}

export function MobileLeadControl({
  thread,
  lead,
}: {
  thread: EnvironmentThreadShell;
  lead: NonNullable<ReturnType<typeof useMobileLead>>;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const openThread = useOpenLinkedThread();
  const target = scopeThreadRef(thread.environmentId, lead.threadId);
  const owner = thread.id === lead.threadId;
  const { environmentId } = thread;
  const attention = useAtomValue(
    useMemo(
      () =>
        Atom.make(
          (get) =>
            owner &&
            readLeadAttention(get, {
              environmentId,
              lead,
              shells: environmentThreadShells,
            }),
        ),
      [environmentId, lead, owner],
    ),
  );
  const title = owner ? gt("Lead", { $context: "project thread role" }) : gt("Back to Lead");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={attention ? gt("Lead needs attention") : title}
      className="min-h-[44px] self-start flex-row items-center gap-1.5 px-1 active:opacity-70 android:min-h-[48px]"
      onPress={() => {
        Keyboard.dismiss();
        if (owner) navigation.navigate("ThreadLead", target);
        else openThread(target);
      }}
    >
      {attention ? (
        <View className="size-2 rounded-full bg-warning-foreground" />
      ) : (
        <SymbolView
          name={owner ? (lead.completed ? "checkmark" : "arrow.triangle.branch") : "chevron.left"}
          size={14}
          tintColorClassName="accent-foreground"
        />
      )}
      <Text className="font-t3-medium text-sm text-foreground">{title}</Text>
      {owner ? (
        <SymbolView name="chevron.down" size={12} tintColorClassName="accent-foreground-muted" />
      ) : null}
    </Pressable>
  );
}

export function MobileLeadSheet({ route: { params } }: StaticScreenProps<ScopedThreadRef>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const thread = useQuietThreadShell(params);
  const lead = useMobileLead(params.environmentId, thread);
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <SheetHeader
        title={gt("Lead", { $context: "project thread role" })}
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-4 px-5 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) }}
        >
          {lead?.threadId === params.threadId ? (
            <Sources environmentId={params.environmentId} lead={lead} />
          ) : (
            <Text className="text-foreground-muted">
              {gt("Lead unavailable. Check the connection and project access.")}
            </Text>
          )}
        </ScrollView>
      </ScreenContent>
    </View>
  );
}

function Sources({ environmentId, lead }: { environmentId: EnvironmentId; lead: ThreadLead }) {
  const gt = useGT();
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const threads = useVisibleThreadShells();
  const hidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Retain idle children and older linked threads while this detail sheet is visible.
  useEffect(() => {
    const releases = [lead.threadId, ...lead.linkedThreadIds]
      .filter(
        (id) =>
          id === lead.threadId ||
          !appAtomRegistry.get(
            environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, id)),
          ),
      )
      .map((id) => threadFamilies.mount(appAtomRegistry, environmentId, id));
    return () => {
      for (const release of releases) release();
    };
  }, [environmentId, lead.threadId, lead.linkedThreadIds]);
  const { statusRows, workers, missing } = leadSources(environmentId, lead, threads);
  const pending = lead.workers?.filter((worker) => !worker.threadId) ?? [];
  const unavailable = missing.some(
    (id) => !hidden.has(threadKey(scopeThreadRef(environmentId, id))),
  );
  const open = (threadId: ThreadId) => {
    if (threadId === lead.threadId) {
      navigation.goBack();
      return;
    }
    const target = scopeThreadRef(environmentId, threadId);
    if (openInspector(scopeThreadRef(environmentId, lead.threadId), { type: "thread", ...target }))
      return;
    navigation.dispatch(StackActions.replace("Thread", target));
  };
  return (
    <>
      <View className="gap-1">
        <Text className="text-sm text-foreground-muted">
          {lead.completed ? gt("Goal complete") : gt("Lead goal")}
        </Text>
        <Text selectable className="font-t3-medium text-xl text-foreground">
          {lead.goal}
        </Text>
      </View>
      <View className="gap-2">
        {pending.map((worker) => (
          <View
            key={worker.requestId + worker.task}
            className="rounded-2xl border border-border bg-card-alt p-3"
          >
            <Text className="text-base text-foreground">{worker.task}</Text>
            <Text className="text-sm text-warning-foreground">
              {worker.launchFailed ? gt("Didn’t start") : gt("Launch unconfirmed")}
            </Text>
          </View>
        ))}
        {statusRows.map((thread) => {
          const worker = workers.get(thread.id);
          const status = worker ? workerStatus(worker, thread) : leadWorkStatus(thread);
          const attention = worker
            ? needsWorkerAttention(workerStatus(worker, thread))
            : leadWorkPriority(leadWorkStatus(thread)) < 2;
          return (
            <Pressable
              key={thread.id}
              accessibilityRole="button"
              className="min-h-12 flex-row items-center gap-3 rounded-2xl border border-border bg-card-alt px-4 py-3 active:opacity-70"
              onPress={() => open(thread.id)}
            >
              <View className="min-w-0 flex-1 gap-1">
                <Text className="text-base font-t3-medium text-foreground">
                  {worker?.task ?? thread.title}
                </Text>
                <Text
                  className={
                    attention
                      ? "text-sm font-t3-medium text-warning-foreground"
                      : "text-sm text-foreground-muted"
                  }
                >
                  {describe(status, thread, gt)}
                </Text>
              </View>
              <SymbolView
                name="chevron.right"
                size={14}
                tintColorClassName="accent-foreground-muted"
              />
            </Pressable>
          );
        })}
        {unavailable ? (
          <Text className="text-foreground-muted">{gt("A linked thread is unavailable.")}</Text>
        ) : null}
        {!statusRows.length && !pending.length && !unavailable ? (
          <Text className="text-foreground-muted">
            {gt("No delegated agents or linked threads yet.")}
          </Text>
        ) : null}
      </View>
    </>
  );
}

function describe(
  status: ReturnType<typeof workerStatus> | ReturnType<typeof leadWorkStatus>,
  thread: EnvironmentThreadShell,
  gt: ReturnType<typeof useGT>,
) {
  switch (status) {
    case "needs-you":
      if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval")
        return gt("Review approval");
      if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input")
        return gt("Answer question");
      return thread.hasActionableProposedPlan ? gt("Review plan") : gt("Needs you");
    case "approval":
      return gt("Review approval");
    case "question":
      return gt("Answer question");
    case "plan":
      return gt("Review plan");
    case "checks-failed":
      return gt("Review failed checks");
    case "failed":
      return gt("Review failure");
    case "ready-to-merge":
      return gt("Ready to merge");
    case "ready-for-review":
      return gt("Ready for review");
    case "unknown":
      return gt("Status unavailable");
    case "unconfirmed":
      return gt("Launch unconfirmed");
    case "not-started":
      return gt("Didn’t start");
    case "interrupted":
      return gt("Interrupted");
    case "cancelled":
      return gt("Cancelled");
    case "rolled_back":
      return gt("Rolled back");
    case "queued":
      return gt("Queued");
    case "done":
      return gt("Done", { $context: "thread work status" });
    case "completed":
      return gt("Run complete");
    default:
      return gt("Working");
  }
}
