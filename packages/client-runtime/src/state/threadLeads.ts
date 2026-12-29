import {
  isBotHome,
  isListedThreadLineage,
  type ThreadId,
  type ThreadLead,
  type LeadWorker,
  type EnvironmentId,
  type ThreadLeadSnapshot,
  WS_METHODS,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { threadKey } from "./entities.ts";
import type { createEnvironmentThreadShellAtoms } from "./threadShell.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import { isWorkThread, resolveThreadWorkGroup, type WorkGroup } from "./workGroups.ts";
import { resolveThreadCurrentPullRequestLink } from "../threadPullRequests.ts";

export function createThreadLeadAtoms<R, E>(runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>) {
  return {
    directory: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:thread-leads",
      tag: WS_METHODS.threadLeadsSubscribe,
      idleTtlMs: 0,
    }),
    write: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:thread-leads:write",
      tag: WS_METHODS.threadLeadsWrite,
    }),
  };
}

type Candidate = Pick<
  EnvironmentThreadShell,
  | "id"
  | "projectId"
  | "environmentId"
  | "lineage"
  | "archivedAt"
  | "deletedAt"
  | "bot"
  | "delegatedFrom"
>;

export function canCoordinate(thread: Candidate): boolean {
  return (
    thread.archivedAt === null &&
    thread.deletedAt === null &&
    !isBotHome(thread) &&
    thread.delegatedFrom == null &&
    isListedThreadLineage(thread.lineage)
  );
}

export function leadCandidates(
  owner: Candidate,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  directory: ThreadLeadSnapshot,
) {
  const excluded = new Set<ThreadId>([owner.id]);
  for (const lead of directory.leads) {
    if (lead.threadId === owner.id) continue;
    excluded.add(lead.threadId);
    for (const id of lead.linkedThreadIds) excluded.add(id);
  }
  return threads.filter(
    (thread) =>
      thread.environmentId === owner.environmentId &&
      thread.projectId === owner.projectId &&
      !excluded.has(thread.id) &&
      canCoordinate(thread),
  );
}

type LeadSource = Parameters<typeof resolveThreadWorkGroup>[0] & {
  readonly source?: {
    readonly pendingRuntimeRequest: { readonly userOnly?: boolean | undefined } | null;
  };
};
export function leadWorkStatus(thread: LeadSource): WorkGroup | "unknown" | "checks-failed" {
  // Only a user can answer a delegated secret or sign-in request, even on a child run.
  if (thread.hasPendingUserInput && thread.source?.pendingRuntimeRequest?.userOnly)
    return "needs-you";
  const group = resolveThreadWorkGroup(thread);
  if (group === "needs-you") return group;
  const pr = resolveThreadCurrentPullRequestLink(thread.pullRequests);
  if (pr?.snapshot?.state === "open" && pr.snapshot.checksState === "failing")
    return "checks-failed";
  if (group === "working" || group === "failed") return group;
  if (pr?.snapshot === null || (!pr && !thread.latestRun)) return "unknown";
  return group;
}

export function leadWorkPriority(status: ReturnType<typeof leadWorkStatus>): number {
  switch (status) {
    case "needs-you":
      return 0;
    case "checks-failed":
    case "failed":
      return 1;
    case "working":
      return 2;
    default:
      return 3;
  }
}

type WorkerShell = Pick<
  EnvironmentThreadShell,
  | "id"
  | "bot"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "hasActionableProposedPlan"
  | "pendingSubagentRequest"
> & {
  latestRun: Pick<NonNullable<EnvironmentThreadShell["latestRun"]>, "runId" | "status"> | null;
};

export function workerStatus(worker: LeadWorker, thread?: WorkerShell | null) {
  if (!worker.threadId || !worker.runId) return worker.launchFailed ? "not-started" : "unconfirmed";
  if (thread && (thread.id !== worker.threadId || thread.bot?.id !== worker.bot?.id))
    return "unknown";
  // A follow-up can need a different decision or finish differently than this assignment.
  if (thread?.latestRun?.runId !== worker.runId) return worker.status ?? "unknown";
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") return "approval";
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input")
    return "question";
  if (thread.hasActionableProposedPlan) return "plan";
  return thread.latestRun.status;
}

export function needsWorkerAttention(status: ReturnType<typeof workerStatus>) {
  return [
    "not-started",
    "unconfirmed",
    "approval",
    "question",
    "plan",
    "failed",
    "interrupted",
  ].includes(status);
}

/** Only the actual source of a user-only question can answer it. The parent is a rollup. */
export function leadSources<
  T extends LeadSource &
    Pick<
      EnvironmentThreadShell,
      "id" | "projectId" | "environmentId" | "archivedAt" | "deletedAt" | "bot"
    >,
>(environmentId: EnvironmentId, lead: ThreadLead, threads: ReadonlyArray<T>) {
  const linked = new Set(lead.linkedThreadIds);
  const workers = new Map(lead.workers?.map((worker) => [worker.threadId, worker]));
  const children: T[] = [];
  const rows = threads.filter((thread) => {
    if (
      thread.environmentId !== environmentId ||
      thread.projectId !== lead.projectId ||
      !isWorkThread(thread)
    )
      return false;
    if (
      thread.lineage.relationshipToParent === "subagent" &&
      thread.lineage.parentThreadId === lead.threadId
    ) {
      children.push(thread);
      return true;
    }
    return thread.id === lead.threadId || linked.has(thread.id);
  });
  const delegated = new Set(children.map((child) => child.id));
  const statusRows = rows
    .map((thread) => {
      if (thread.id !== lead.threadId || !thread.pendingSubagentRequest) return thread;
      const shownAtSource = children.some((child) =>
        thread.pendingSubagentRequest === "approval"
          ? child.hasPendingApprovals
          : child.hasPendingUserInput && child.source?.pendingRuntimeRequest?.userOnly,
      );
      return shownAtSource ? { ...thread, pendingSubagentRequest: null } : thread;
    })
    .filter(
      (thread) =>
        thread.id !== lead.threadId || !["done", "unknown"].includes(leadWorkStatus(thread)),
    );
  const priority = (thread: T) => {
    const worker = workers.get(thread.id);
    if (!worker) return leadWorkPriority(leadWorkStatus(thread));
    return needsWorkerAttention(workerStatus(worker, thread)) ? 0 : 2;
  };
  statusRows.sort((a, b) => priority(a) - priority(b));
  const shown = new Set(rows.map((thread) => thread.id));
  return {
    statusRows,
    delegated,
    workers,
    missing: lead.linkedThreadIds.filter((id) => !shown.has(id)),
  };
}

export function readLeadAttention(
  get: Atom.AtomContext,
  {
    environmentId,
    lead,
    shells,
  }: {
    environmentId: EnvironmentId;
    lead: ThreadLead;
    shells: Pick<
      ReturnType<typeof createEnvironmentThreadShellAtoms>,
      "hiddenThreadKeysAtom" | "quietThreadShellAtom"
    >;
  },
) {
  if (lead.workers?.some((worker) => !worker.threadId)) return true;
  const workers = new Map(lead.workers?.map((worker) => [worker.threadId, worker]));
  const hidden = get(shells.hiddenThreadKeysAtom);
  return [lead.threadId, ...lead.linkedThreadIds].some((id) => {
    const ref = { environmentId, threadId: id };
    if (hidden.has(threadKey(ref))) return false;
    const thread = get(shells.quietThreadShellAtom(ref));
    const worker = workers.get(id);
    if (worker) return needsWorkerAttention(workerStatus(worker, thread));
    return (
      thread !== null &&
      thread.projectId === lead.projectId &&
      isWorkThread(thread) &&
      leadWorkPriority(leadWorkStatus(thread)) < 2
    );
  });
}
