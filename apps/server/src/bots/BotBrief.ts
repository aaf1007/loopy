import {
  BotError,
  isBotHome,
  isListedThreadLineage,
  type BotBriefInput,
  type BotBriefItem,
  type BotBriefResult,
  type OrchestrationV2ThreadShell,
  type ProjectId,
} from "@t3tools/contracts";
import { classifyWork } from "@t3tools/shared/threadWork";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import {
  resolveThreadCurrentPullRequestLink,
  threadPullRequestsOf,
} from "../sourceControl/threadPullRequests.ts";
import * as Bots from "./BotService.ts";
import { hostOffsets } from "./HostTimes.ts";

const rank = { approval: 0, question: 1, attention: 2, failed: 3, checks: 3, stale: 4, review: 5 };
const staleAfterMs = 24 * 60 * 60 * 1000;

function classify(thread: OrchestrationV2ThreadShell, now: number) {
  const request = thread.pendingRuntimeRequest;
  const approval =
    request !== null && request.kind !== "auth_refresh" && request.kind !== "user_input";
  const question = request?.kind === "user_input";
  if (question && request.userOnly) return "question";
  const parked =
    thread.status !== "failed" &&
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []);
  const pullRequests = threadPullRequestsOf(thread);
  const group = classifyWork(
    {
      ...thread,
      pullRequests,
      hasPendingApprovals: approval,
      hasPendingUserInput: question,
      latestRun:
        thread.latestRunId === null
          ? null
          : {
              runId: thread.latestRunId,
              status: thread.status === "idle" ? "completed" : thread.status,
            },
      runtime:
        thread.latestRunId === null && !parked
          ? null
          : {
              activeRunId: thread.activeRunId,
              status: parked ? "idle" : (thread.activityRunStatus ?? thread.status),
              lastErrorClass: thread.lastErrorClass,
            },
    },
    resolveThreadCurrentPullRequestLink,
  );
  if (group === "done" || group === "working") return group;
  if (approval) return "approval";
  if (question) return "question";
  if (thread.status === "failed") return group === "failed" ? "failed" : "attention";
  const link = resolveThreadCurrentPullRequestLink(pullRequests);
  if (link && (!link.snapshot || now - Date.parse(link.snapshot.syncedAt) > staleAfterMs))
    return "stale";
  if (group === "failed") return "checks";
  return group === "needs-you" ? "attention" : "review";
}

export const make = Effect.gen(function* () {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const threads = yield* Orchestrator.OrchestratorV2;
  const bots = yield* Bots.BotService;
  const scoped = Effect.fn("BotBrief.scoped")(function* (
    requested: readonly ProjectId[],
    authorize: Effect.Effect<void, BotError>,
  ): Effect.fn.Return<BotBriefResult, BotError> {
    yield* authorize;
    const projectIds = [...new Set(requested)];
    const allowed = Effect.fn("BotBrief.allowed")(
      function* () {
        const rows = yield* projects.listShells({ projectIds });
        return new Set(rows.filter((row) => row.archivedAt == null).map((row) => row.id));
      },
      Effect.mapError(
        () => new BotError({ code: "storage", message: "Could not read the selected projects." }),
      ),
    );
    const initial = yield* allowed();
    const sources = yield* Effect.forEach(
      projectIds.filter((id) => initial.has(id)),
      (projectId) =>
        authorize.pipe(
          Effect.andThen(
            threads.getShellSnapshot({ projectId, location: "active" }).pipe(
              Effect.map((snapshot) => ({ projectId, threads: snapshot.threads })),
              Effect.orElseSucceed(() => null),
            ),
          ),
        ),
      { concurrency: 2 },
    );
    const current = yield* allowed();
    yield* authorize;
    const at = yield* DateTime.now;
    const now = DateTime.toEpochMillis(at);
    const unavailable = new Set(projectIds);
    const work = new Map<string, BotBriefItem>();
    let working = 0;
    for (const source of sources) {
      if (!source || !current.has(source.projectId)) continue;
      unavailable.delete(source.projectId);
      for (const thread of source.threads) {
        if (
          thread.projectId !== source.projectId ||
          thread.deletedAt ||
          thread.archivedAt ||
          isBotHome(thread)
        )
          continue;
        if (
          !isListedThreadLineage(thread.lineage) &&
          thread.lineage.relationshipToParent !== "subagent"
        )
          continue;
        const reason = classify(thread, now);
        if (reason === "done") continue;
        if (reason === "working") {
          working++;
          continue;
        }
        // The parent can surface the same approval. Link to the original request only once.
        const key = thread.pendingRuntimeRequest
          ? [source.projectId, thread.lineage.rootThreadId, thread.pendingRuntimeRequest.id]
              .map((part) => part.length + ":" + part)
              .join("")
          : "thread:" + thread.id;
        if (work.has(key) && thread.lineage.relationshipToParent !== "subagent") continue;
        work.set(key, {
          projectId: source.projectId,
          threadId: thread.id,
          title: thread.title.slice(0, 160),
          reason,
          updatedAt: DateTime.formatIso(thread.updatedAt),
        });
      }
    }
    const items = [...work.values()].sort(
      (a, b) =>
        rank[a.reason] - rank[b.reason] ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.threadId.localeCompare(b.threadId),
    );
    return {
      observedAt: DateTime.formatIso(at),
      working,
      unavailable: [...unavailable],
      total: items.length,
      items: items.slice(0, 3),
    };
  });
  const read = Effect.fn("BotBrief.read")(function* (input: BotBriefInput) {
    const result = yield* scoped(input.projectIds, bots.requireRevision(input));
    const { timeZone } = input;
    // A device can know a newer zone than this host. That must not hide the project statuses.
    if (!timeZone || Option.isNone(DateTime.zoneMakeNamed(timeZone))) return result;
    const times = [result.observedAt, ...result.items.map((item) => item.updatedAt)];
    return { ...result, hostOffsetsMs: hostOffsets(timeZone, times) };
  });
  return { read, scoped };
});
