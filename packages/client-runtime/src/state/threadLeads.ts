import {
  isBotHome,
  isListedThreadLineage,
  type ThreadId,
  type ThreadLeadSnapshot,
  WS_METHODS,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import { resolveThreadWorkGroup, type WorkGroup } from "./workGroups.ts";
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
