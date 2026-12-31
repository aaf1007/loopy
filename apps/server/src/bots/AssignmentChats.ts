import {
  resolveProjectProviderInstanceEnabled,
  BotAssignment,
  BotError,
  type AssignmentChat,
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
import { answer } from "./SideAnswer.ts";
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
  engine: Pick<OrchestratorV2Shape, "getThreadRecords">;
  bots: Pick<BotService["Service"], "requireAssignment">;
  history: Effect.Success<typeof SideHistory.make>;
  settings: ServerSettingsService["Service"]["getSettings"];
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
    const config = yield* settings.pipe(Effect.mapError(denied));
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

  return {
    post,
    observe: (target: AssignmentChat) =>
      Stream.unwrap(lookup(target).pipe(Effect.as(history.observe(target)))),
  };
}
