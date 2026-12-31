import {
  MessageId,
  type OrchestrationV2Subagent,
  type SideInput,
  type SideReply,
  type SideTurn,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";

type Task = Pick<
  OrchestrationV2Subagent,
  | "id"
  | "childThreadId"
  | "providerInstanceId"
  | "driver"
  | "status"
  | "result"
  | "cancelledRunId"
  | "model"
  | "botAssignment"
>;

export const make = Effect.gen(function* () {
  const projections = yield* ProjectionStoreV2;
  const sessions = yield* ProviderSessionManagerV2;

  const resolve = Effect.fn("LiveAssignment.resolve")(
    function* (task: Task) {
      const threadId = task.childThreadId;
      if (
        !threadId ||
        !task.botAssignment ||
        task.status !== "running" ||
        task.result !== null ||
        task.cancelledRunId
      )
        return null;
      const { thread, runs, runtimeRequests } = yield* projections.getThreadRecords(
        threadId,
        ["runs", "runtimeRequests"],
        {
          runStatuses: ["running"],
          runtimeRequestStatuses: ["pending"],
        },
      );
      const [run] = runs;
      const assigned =
        run?.delegatedTaskId ??
        (thread.forkedFrom?.type === "node" ? thread.forkedFrom.nodeId : null);
      if (
        !run ||
        run.status !== "running" ||
        run.threadId !== threadId ||
        runs.length !== 1 ||
        runtimeRequests.length ||
        assigned !== task.id ||
        !run.activeAttemptId ||
        !run.providerThreadId ||
        thread.activeProviderThreadId !== run.providerThreadId ||
        run.providerInstanceId !== task.providerInstanceId ||
        run.modelSelection.model !== task.model ||
        !thread.worktreePath ||
        thread.archivedAt ||
        thread.deletedAt ||
        thread.botAssignment?.sourceRevision !== task.botAssignment.sourceRevision ||
        thread.projectId !== task.botAssignment.projectId
      )
        return null;
      const { providerThreads, providerTurns } = yield* projections.getThreadRecords(
        threadId,
        ["providerThreads", "providerTurns"],
        {
          providerThreadIds: [run.providerThreadId],
          providerTurnAttemptIds: [run.activeAttemptId],
        },
      );
      const [provider] = providerThreads;
      const turns = providerTurns.filter(
        (t) =>
          t.status === "running" &&
          t.nodeId === run.rootNodeId &&
          t.providerThreadId === run.providerThreadId,
      );
      const [active] = turns;
      if (
        !active ||
        turns.length !== 1 ||
        !provider?.providerSessionId ||
        provider.appThreadId !== threadId ||
        provider.driver !== task.driver ||
        provider.providerInstanceId !== task.providerInstanceId
      )
        return null;
      const found = yield* sessions.get(provider.providerSessionId);
      if (Option.isNone(found)) return null;
      const live = found.value;
      const policy = live.providerSession.capabilities.turns;
      if (
        !policy.supportsActiveSteering ||
        policy.activeSteeringInterruptsTools ||
        live.instanceId !== task.providerInstanceId ||
        live.driver !== task.driver ||
        live.providerSession.cwd !== thread.worktreePath ||
        live.providerSessionId !== provider.providerSessionId ||
        (yield* projections.hasRunInterruptRequest(threadId, run.id))
      )
        return null;
      const turn: SideTurn = { runId: run.id, providerTurnId: active.id };
      return { turn, threadId, provider, live };
    },
    Effect.orElseSucceed(() => null),
  );

  const send = Effect.fn("LiveAssignment.send")(function* (
    task: Task,
    input: SideInput,
  ): Effect.fn.Return<SideReply> {
    if (input.action !== "guide" || !input.turn) return { type: "review" };
    const target = yield* resolve(task);
    if (
      !target ||
      target.turn.runId !== input.turn.runId ||
      target.turn.providerTurnId !== input.turn.providerTurnId
    )
      return { type: "unavailable" };
    // Ordinary message dispatch can turn an unread steer into a new run. This check expires with the turn.
    return yield* target.live
      .steerTurn({
        ...target.turn,
        threadId: target.threadId,
        providerThread: target.provider,
        message: {
          messageId: MessageId.make("side-check:" + input.id),
          text: [
            "Include one additional verification in this assignment, within its current scope and permissions.",
            "Keep any read-only restriction. Do not change the scope, access other projects or accounts, publish, or send anything.",
            "Include the outcome or blocker in your existing result to the lead. Do not quote the private request.",
            "Requested check: " + input.text,
          ].join("\n"),
          attachments: [],
          createdBy: "user",
          creationSource: "web",
        },
      })
      .pipe(
        Effect.timeout("20 seconds"),
        Effect.match({
          onFailure: () => ({ type: "interrupted" as const }),
          onSuccess: () => ({ type: "sent" as const }),
        }),
      );
  });
  return {
    send,
    current: (task: Task) => resolve(task).pipe(Effect.map((value) => value?.turn ?? null)),
  };
});
