import {
  scopedProjectKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  threadPullRequestKeyOf,
  visibleThreadPullRequests,
} from "@t3tools/client-runtime/thread-pull-requests";
import type { ScopedProjectRef, ThreadPullRequestLink } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { filterSidebarV2VisibleThreads } from "../Sidebar.logic";
import { resolveBackgroundThreadRunStatus } from "../backgroundThreadAnnouncement";
import { createProjectActivitySelector } from "./projectActivity.logic";

const MAX_CHANGES = 12;
const MAX_PULL_REQUESTS = 128;

const epoch = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 8_640_000_000_000_000 }));

const Departure = Schema.Struct({
  at: epoch,
  partial: Schema.Boolean,
  pullRequests: Schema.Array(Schema.Tuple([Schema.String, Schema.String])).check(
    Schema.isMaxLength(MAX_PULL_REQUESTS),
  ),
});
type Departure = typeof Departure.Type;

const Change = Schema.Struct({
  key: Schema.String,
  kind: Schema.Literals(["completed", "failed", "pullRequest"]),
  status: Schema.optionalKey(
    Schema.Literals(["checksFailed", "ready", "closed", "merged", "pullRequest"]),
  ),
  at: epoch,
});
type Change = typeof Change.Type;

const Recap = Schema.Struct({
  returnedAt: epoch,
  changes: Schema.Array(Change).check(Schema.isMaxLength(MAX_CHANGES)),
  decisions: Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_CHANGES)),
  partial: Schema.Boolean,
});
export type Recap = typeof Recap.Type;

const Visit = Schema.Struct({
  departure: Schema.NullOr(Departure),
  latest: Schema.NullOr(Recap),
});
export type Visit = typeof Visit.Type;
export const isVisit = Schema.is(Visit);

interface LinkedChange {
  readonly link: ThreadPullRequestLink;
  readonly conflicting?: boolean;
  readonly thread: EnvironmentThreadShell;
}

function timestamp(value: string | null | undefined): number {
  return Date.parse(value ?? "") || 0;
}

function prStatus({ link: { snapshot }, conflicting }: LinkedChange): string {
  if (conflicting) return "conflicting";
  return JSON.stringify([
    snapshot?.state,
    snapshot?.checksState,
    snapshot?.reviewDecision,
    snapshot?.isDraft,
    snapshot?.mergeability,
    snapshot?.rebaseRequired,
  ]);
}

function prLabel({ snapshot }: ThreadPullRequestLink) {
  if (!snapshot) return "pullRequest";
  if (snapshot.state !== "open") return snapshot.state;
  if (snapshot.checksState === "failing") return "checksFailed";
  if (
    !snapshot.isDraft &&
    snapshot.checksState === "passing" &&
    snapshot.reviewDecision === "approved" &&
    snapshot.mergeability === "mergeable" &&
    !snapshot.rebaseRequired
  )
    return "ready";
  return "pullRequest";
}

function threadKey(thread: EnvironmentThreadShell): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

export function profileActivity(input: {
  readonly projectRefs: readonly ScopedProjectRef[];
  readonly partial: boolean;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly localLastVisitedAtById: Readonly<Record<string, string>>;
  readonly now: string;
}) {
  const keys = new Set(input.projectRefs.map(scopedProjectKey));
  const threads = new Map<string, EnvironmentThreadShell>();
  const pullRequests = new Map<string, LinkedChange>();
  let partial = input.partial;
  for (const thread of filterSidebarV2VisibleThreads(
    input.threads,
    keys,
    input.delegatedUnderParent,
  )) {
    if (thread.deletedAt !== null) continue;
    const key = threadKey(thread);
    const previous = threads.get(key);
    if (!previous || timestamp(previous.updatedAt) < timestamp(thread.updatedAt)) {
      threads.set(key, thread);
    }
  }
  for (const thread of threads.values()) {
    for (const link of visibleThreadPullRequests(thread.pullRequests)) {
      if (!link.snapshot) partial = true;
      const key = threadPullRequestKeyOf(link);
      const previous = pullRequests.get(key);
      const at = timestamp(link.snapshot?.syncedAt);
      const previousAt = timestamp(previous?.link.snapshot?.syncedAt);
      if (!previous || at > previousAt) {
        pullRequests.set(key, { link, thread });
      } else if (at === previousAt && prLabel(link) !== prLabel(previous.link)) {
        partial = true;
        pullRequests.set(key, { ...previous, conflicting: true });
      }
    }
  }
  const attention = createProjectActivitySelector({ ...input, threads: [...threads.values()] })(
    input.projectRefs,
  );
  const decisions = new Map<string, "approval" | "input" | "request" | "limited" | "failed">();
  const failures = new Set<string>();
  for (const { kind, threadRef } of attention.destinations) {
    if (kind === "failed") {
      const key = scopedThreadKey(threadRef);
      failures.add(key);
      const run = threads.get(key)?.latestRun;
      if (run?.status !== "failed" || !run.completedAt) decisions.set(key, kind);
    }
    if (kind === "approval" || kind === "input" || kind === "request" || kind === "limited") {
      decisions.set(scopedThreadKey(threadRef), kind);
    }
  }
  return {
    threads,
    pullRequests,
    decisions,
    failures,
    partial,
    unavailable: input.partial,
    projectKeys: keys,
  };
}
export type ProfileActivity = ReturnType<typeof profileActivity>;

export function departure(activity: ProfileActivity, at: number): Departure {
  const pullRequests: [string, string][] = [];
  for (const [key, entry] of activity.pullRequests) {
    if (pullRequests.length === MAX_PULL_REQUESTS) break;
    pullRequests.push([key, prStatus(entry)]);
  }
  return {
    at,
    partial: activity.partial || activity.pullRequests.size > MAX_PULL_REQUESTS,
    pullRequests,
  };
}

export function catchUp(
  previous: Departure | null,
  activity: ProfileActivity,
  returnedAt: number,
  retained?: Recap,
): Recap | null {
  if (!previous || returnedAt <= previous.at) return null;
  const changes: Change[] = [...(retained?.changes ?? [])];
  const departedAt = previous.at;
  let partial = previous.partial || activity.partial || activity.decisions.size > MAX_CHANGES;
  function record(change: Change) {
    if (change.at <= departedAt || change.at > returnedAt) return;
    if (retained && changes.some((item) => item.key === change.key && item.kind === change.kind))
      return;
    const index = changes.findIndex((item) => item.at < change.at);
    changes.splice(index === -1 ? changes.length : index, 0, change);
    if (changes.length > MAX_CHANGES) {
      partial = true;
      changes.pop();
    }
  }

  for (const [key, thread] of activity.threads) {
    const outcome = resolveBackgroundThreadRunStatus(thread);
    if (outcome === "completed" || outcome === "failed") {
      const at = timestamp(thread.latestRun?.completedAt);
      if (!at) partial = true;
      record({ key, kind: outcome, at });
    }
  }
  const baseline = new Map(previous.pullRequests);
  for (const [key, entry] of activity.pullRequests) {
    const { link, conflicting } = entry;
    const snapshot = link.snapshot;
    // A sync timestamp alone is not a change. Checks can change without bumping updatedAt.
    const changed = baseline.has(key) && baseline.get(key) !== prStatus(entry);
    const at = Math.max(
      0,
      ...[
        link.linkedAt,
        snapshot?.updatedAt,
        snapshot?.mergedAt,
        snapshot?.closedAt,
        changed ? snapshot?.syncedAt : null,
      ]
        .map(timestamp)
        .filter((value) => value <= returnedAt),
    );
    const syncedAt = timestamp(snapshot?.syncedAt);
    const status =
      !conflicting && syncedAt > departedAt && syncedAt <= returnedAt
        ? prLabel(link)
        : "pullRequest";
    record({ key, kind: "pullRequest", at, status });
  }
  const decisions = [...activity.decisions.keys()].slice(0, MAX_CHANGES);
  if (!changes.length && !decisions.length && !partial) return null;
  return { returnedAt, changes, decisions, partial };
}

export function recapRows(recap: Recap, activity: ProfileActivity) {
  const rows = [];
  let partial = recap.partial || activity.partial;
  for (const key of recap.decisions) {
    const kind = activity.decisions.get(key);
    const thread = activity.threads.get(key);
    if (kind && thread)
      rows.push({ key, kind, thread, title: thread.title, actionable: true, pending: true });
  }
  for (const change of recap.changes) {
    const { key, kind } = change;
    if (kind === "pullRequest") {
      const current = activity.pullRequests.get(key);
      if (!current) {
        partial = true;
        continue;
      }
      const { link, thread } = current;
      const status = !current.conflicting && change.status === prLabel(link) ? change.status : kind;
      rows.push({
        key,
        kind: status,
        thread,
        title: `${link.repository}#${link.number}`,
        actionable: status === "checksFailed" || status === "ready",
        pending: false,
      });
      continue;
    }
    const thread = activity.threads.get(key);
    if (!thread) {
      partial = true;
      continue;
    }
    rows.push({
      key,
      kind,
      thread,
      title: thread.title,
      pending: false,
      actionable:
        kind === "failed" &&
        activity.failures.has(key) &&
        timestamp(thread.latestRun?.completedAt) === change.at,
    });
  }
  return { rows, partial };
}
