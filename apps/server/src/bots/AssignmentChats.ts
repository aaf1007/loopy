import {
  resolveProjectProviderInstanceEnabled,
  BotAssignment,
  BotError,
  type AssignmentChat,
  SideAccess,
  type SideInput,
  type SideReply,
} from "@t3tools/contracts";
import { sideMessageIntent } from "@t3tools/shared/sideMessage";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { OrchestratorV2Shape } from "../orchestration-v2/Orchestrator.ts";
import type { ServerSettingsService } from "../serverSettings.ts";
import type { BotService } from "./BotService.ts";
import { answer, recipient } from "./SideAnswer.ts";
import type * as LiveAssignment from "./LiveAssignment.ts";
import type * as SideHistory from "./SideHistory.ts";

const same = Schema.toEquivalence(BotAssignment);
const denied = () => new BotError({ code: "denied", message: "This assignment is unavailable." });

export function make({
  engine,
  bots,
  history,
  settings,
  generation,
  live,
}: {
  live?: Effect.Success<typeof LiveAssignment.make>;
  engine: Pick<OrchestratorV2Shape, "getThreadRecords" | "streamDomainEvents">;
  bots: Pick<BotService["Service"], "requireAssignment" | "profileChanges">;
  history: Effect.Success<typeof SideHistory.make>;
  settings: Pick<ServerSettingsService["Service"], "getSettings" | "streamChanges">;
  generation: Pick<ProviderTextGeneration, "generateSideReply">;
}) {
  const lookup = Effect.fn("AssignmentChats.lookup")(function* (target: AssignmentChat) {
    const { threadId, childThreadId, taskId, runId, assignment } = target;
    const { thread: parent, subagents } = yield* engine
      .getThreadRecords(threadId, ["subagents"], { subagentIds: [taskId], subagentRunIds: [runId] })
      .pipe(Effect.mapError(denied));
    const task = subagents.find((t) => t.id === taskId);
    if (
      !task ||
      task.origin !== "app_owned" ||
      task.remoteChild ||
      task.runId !== runId ||
      task.threadId !== threadId ||
      task.childThreadId !== childThreadId ||
      !task.botAssignment ||
      !same(task.botAssignment, assignment) ||
      parent.id !== threadId ||
      parent.deletedAt ||
      parent.botAssignment ||
      parent.bot?.leadId ||
      parent.bot?.id !== assignment.lead.id ||
      parent.projectId !== assignment.projectId
    )
      return yield* denied();
    const { thread: child } = yield* engine
      .getThreadRecords(childThreadId, [])
      .pipe(Effect.mapError(denied));
    if (
      child.id !== childThreadId ||
      child.deletedAt ||
      child.lineage.parentThreadId !== threadId ||
      child.lineage.relationshipToParent !== "subagent" ||
      child.creationSource === "provider" ||
      child.projectId !== assignment.projectId ||
      !child.botAssignment ||
      !same(child.botAssignment, assignment)
    )
      return yield* denied();
    return { parent, child, task };
  });

  const verify = Effect.fn("AssignmentChats.verify")(function* (target: AssignmentChat) {
    const current = yield* lookup(target);
    if (current.parent.archivedAt) return yield* denied();
    yield* bots.requireAssignment(current.child);
    return current;
  });

  const respond = Effect.fn("AssignmentChats.respond")(function* (
    target: AssignmentChat,
    input: SideInput,
  ): Effect.fn.Return<SideReply, BotError> {
    const config = yield* settings.getSettings.pipe(Effect.mapError(denied));
    const { task } = yield* verify(target);
    if (
      input.action === "review" ||
      input.action !== sideMessageIntent(input.text, target.assignment.member?.name)
    )
      return { type: "review" };
    if (input.action === "guide") {
      if (
        !live ||
        !resolveProjectProviderInstanceEnabled(
          config,
          target.assignment.projectId,
          task.providerInstanceId,
        )
      )
        return { type: "unavailable" };
      return yield* live.send(task, input);
    }
    return yield* answer(config, generation, task, input.text);
  });

  const post = Effect.fn("AssignmentChats.post")(function* (
    target: AssignmentChat,
    input: SideInput,
  ) {
    yield* verify(target);
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const claim = yield* history.reserve(target, input);
        if (!claim.created) return claim.exchange;
        const reply = yield* restore(respond(target, input)).pipe(
          Effect.onError((cause) =>
            history
              .finish(target, input.id, {
                type: Cause.hasInterruptsOnly(cause) ? "interrupted" : "failed",
              })
              .pipe(Effect.ignore),
          ),
        );
        return yield* history.finish(target, input.id, reply);
      }),
    );
  });

  const access = Effect.fn("AssignmentChats.access")(function* (
    target: AssignmentChat,
  ): Effect.fn.Return<SideAccess, BotError> {
    const { task, child, parent } = yield* lookup(target);
    if (parent.archivedAt || !(yield* Effect.isSuccess(bots.requireAssignment(child))))
      return { mode: "archived", turn: null };
    const config = yield* settings.getSettings.pipe(Effect.mapError(denied));
    const enabled = resolveProjectProviderInstanceEnabled(
      config,
      target.assignment.projectId,
      task.providerInstanceId,
    );
    return {
      mode: generation.generateSideReply && recipient(config, task) ? "answer" : "progress",
      turn: enabled && live ? yield* live.current(task) : null,
    };
  });
  const sameAccess = Schema.toEquivalence(SideAccess);
  const observe = (target: AssignmentChat) => {
    const activity = engine.streamDomainEvents.pipe(
      Stream.filter((event) =>
        event.threadId === target.childThreadId
          ? event.type === "run.updated" ||
            event.type === "provider-turn.updated" ||
            event.type === "runtime-request.updated" ||
            event.type === "provider-thread.updated" ||
            event.type === "thread.deleted" ||
            event.type === "thread.archived" ||
            event.type === "thread.unarchived"
          : event.threadId === target.threadId &&
            (event.type === "thread.archived" ||
              event.type === "thread.unarchived" ||
              event.type === "thread.deleted" ||
              (event.type === "subagent.updated" && event.payload.id === target.taskId)),
      ),
      Stream.mapError(denied),
    );
    const updates = Stream.merge(
      bots.profileChanges,
      Stream.merge(settings.streamChanges, activity),
    ).pipe(
      Stream.mapEffect(() => access(target)),
      Stream.changesWith(sameAccess),
    );
    return Stream.zipLatestWith(updates, history.observe(target), (access, messages) => ({
      access,
      messages,
    }));
  };
  return { post, observe };
}
