import type {
  IssueQueueNodeId,
  IssueQueueWait,
  IssueState,
  PullRequestState,
} from "@t3tools/contracts";

export const issueQueueNodeId = (scope: string, key: string) =>
  `${scope}#${key}`.toLowerCase() as IssueQueueNodeId;

/** The scope and key an id names, or null when it is not one. */
export function parseIssueQueueNodeId(id: string): { scope: string; key: string } | null {
  const match = /^([^#\s]+\/[^#\s]+)#(\d+)$/.exec(id);
  return match === null ? null : { scope: match[1]!, key: match[2]! };
}

/** Each group of issues that wait for one another, so none of them could ever start. */
export function findIssueCycles(
  nodes: ReadonlyArray<{
    readonly id: IssueQueueNodeId;
    readonly waitsFor: ReadonlyArray<IssueQueueNodeId>;
  }>,
): ReadonlyArray<ReadonlyArray<IssueQueueNodeId>> {
  const edges = new Map(nodes.map((node) => [node.id, node.waitsFor]));
  const reachable = new Map<IssueQueueNodeId, ReadonlySet<IssueQueueNodeId>>();
  for (const { id } of nodes) {
    const seen = new Set<IssueQueueNodeId>();
    const pending = [...(edges.get(id) ?? [])];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (seen.has(next)) continue;
      seen.add(next);
      pending.push(...(edges.get(next) ?? []));
    }
    reachable.set(id, seen);
  }
  const grouped = new Set<IssueQueueNodeId>();
  const cycles: IssueQueueNodeId[][] = [];
  for (const { id } of nodes) {
    if (grouped.has(id) || !reachable.get(id)!.has(id)) continue;
    const cycle = nodes
      .map((node) => node.id)
      .filter((other) => reachable.get(id)!.has(other) && reachable.get(other)?.has(id));
    for (const member of cycle) grouped.add(member);
    cycles.push(cycle);
  }
  return cycles;
}

export interface IssueQueueChange {
  readonly number: number;
  readonly url: string;
  readonly state: PullRequestState;
  readonly mergeCommitSha: string | null;
}

/**
 * What the tracker alone says an issue still lacks. Null means every change that resolves it is
 * merged, which proves nothing about the base: the caller looks for each merge commit there.
 */
export function issueQueueWaitOf(
  id: IssueQueueNodeId,
  state: IssueState,
  changes: ReadonlyArray<IssueQueueChange>,
): IssueQueueWait | null {
  const relevant = changes.filter((change) => change.state !== "closed");
  const open = relevant.find((change) => change.state === "open");
  if (state.category !== "closed") {
    return { id, reason: "issue-open", ...changeOf(open) };
  }
  if (state.closeReason !== undefined && state.closeReason !== "completed") {
    return { id, reason: "not-completed" };
  }
  if (open !== undefined) return { id, reason: "change-open", ...changeOf(open) };
  if (relevant.length === 0) return { id, reason: "no-merged-change" };
  const unknown = relevant.find((change) => change.mergeCommitSha === null);
  return unknown === undefined ? null : { id, reason: "unverified", ...changeOf(unknown) };
}

export const changeOf = (change: IssueQueueChange | undefined) =>
  change === undefined ? {} : { change: { number: change.number, url: change.url } };
