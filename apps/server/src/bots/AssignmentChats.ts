import {
  CommandId,
  assignmentChatKey,
  type ResumeAssignment,
  TurnItemId,
  type ShareSideMessage,
  type FollowUpCheck,
  type SideExchange,
  sideExcerpt,
  resolveProjectProviderInstanceEnabled,
  BotAssignment,
  BotError,
  type AssignmentChat,
  type OrchestrationV2AppThread,
  SideAccess,
  type SideInput,
  type SideReply,
} from "@t3tools/contracts";
import { sideMessageIntent } from "@t3tools/shared/sideMessage";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import * as Cause from "effect/Cause";
import * as Equal from "effect/Equal";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { OrchestratorV2Shape } from "../orchestration-v2/Orchestrator.ts";
import type { ServerSettingsService } from "../serverSettings.ts";
import type { BotService } from "./BotService.ts";
import { answer, recipient } from "./SideAnswer.ts";
import * as AssignmentCheck from "./AssignmentCheck.ts";
import type * as LiveAssignment from "./LiveAssignment.ts";
import type * as SideHistory from "./SideHistory.ts";

const shareId = (target: AssignmentChat, id: string) =>
  TurnItemId.make("side-share:" + JSON.stringify([target.threadId, target.taskId, id]));
const same = Schema.toEquivalence(BotAssignment);
const denied = () => new BotError({ code: "denied", message: "This assignment is unavailable." });

export function make({
  engine,
  bots,
  history,
  settings,
  generation,
  live,
  currentCheck,
  checkoutMatches,
  launcher,
}: {
  launcher?: AssignmentCheck.Launcher;
  checkoutMatches?: Effect.Success<typeof AssignmentCheck.checkoutMatches>;
  currentCheck?: Effect.Success<typeof AssignmentCheck.make>;
  live?: Effect.Success<typeof LiveAssignment.make>;
  engine: Pick<
    OrchestratorV2Shape,
    "getThreadRecords" | "streamDomainEvents" | "dispatch" | "getTurnItem"
  >;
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
    if (current.parent.archivedAt || current.task.botResultBlocked) return yield* denied();
    yield* bots.requireAssignment(current.child);
    return current;
  });

  type Checkout = Pick<OrchestrationV2AppThread, "branch" | "worktreePath">;

  const respond = Effect.fn("AssignmentChats.respond")(function* (
    target: AssignmentChat,
    input: SideInput,
    checkout: Checkout,
  ): Effect.fn.Return<SideReply, BotError> {
    if (
      input.action === "review" ||
      input.action !== sideMessageIntent(input.text, target.assignment.member?.name)
    )
      return { type: "review" };
    if (
      input.action === "guide" &&
      input.turn &&
      live &&
      (!checkoutMatches ||
        !checkout.worktreePath ||
        !checkout.branch ||
        !(yield* checkoutMatches(
          checkout.worktreePath,
          checkout.branch,
          target.assignment.sourceRevision,
        )))
    )
      return { type: "unavailable", reason: "checkout" };
    const config = yield* settings.getSettings.pipe(Effect.mapError(denied));
    const { task, child } = yield* verify(target);
    if (input.action === "guide") {
      if (child.worktreePath !== checkout.worktreePath || child.branch !== checkout.branch)
        return { type: "unavailable", reason: "checkout" };
      if (
        !live ||
        !input.turn ||
        !resolveProjectProviderInstanceEnabled(
          config,
          target.assignment.projectId,
          task.providerInstanceId,
        )
      )
        return { type: "unavailable" };
      return yield* live.send(task, input);
    }
    const reply = yield* answer(config, generation, task, input.text);
    if (reply.type !== "unavailable" || !live) return reply;
    // The child may have spoken before the lead gets a progress update. Keep this fallback local.
    const text = yield* live.progress(task);
    return text ? { type: "progress", text } : reply;
  });

  const record = Effect.fn("AssignmentChats.record")(function* (
    target: AssignmentChat,
    input: SideInput & Pick<SideExchange, "check">,
    deliver: (checkout: Checkout) => Effect.Effect<SideReply, BotError>,
  ) {
    const { child } = yield* verify(target);
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const claim = yield* history.reserve(target, input);
        if (!claim.created) return claim.exchange;
        // Once claimed, a launch must finish preparing its worktree even on disconnect.
        const send = deliver(child);
        const reply = yield* (input.check ? send : restore(send)).pipe(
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

  const post = (target: AssignmentChat, input: SideInput) =>
    record(target, input, (checkout) => respond(target, input, checkout));

  const check = (request: FollowUpCheck) => {
    const { target, id, text, check } = request;
    return record(target, { id, text, check, action: "guide" }, () =>
      Effect.gen(function* (): Effect.fn.Return<SideReply, BotError> {
        if (sideMessageIntent(text, target.assignment.member?.name) !== "guide")
          return { type: "review" };
        const { task } = yield* verify(target);
        if (
          !launcher ||
          !currentCheck ||
          !task.modelSelection ||
          !Equal.equals(yield* currentCheck(target), check)
        )
          return { type: "unavailable" };
        return yield* AssignmentCheck.launch(launcher, request, task.modelSelection);
      }),
    );
  };

  const resume = Effect.fn("AssignmentChats.resume")(function* (request: ResumeAssignment) {
    const { target, pausedRunId } = request;
    const { task } = yield* verify(target);
    const pause = task.botPause;
    if (!launcher || !task.modelSelection || pause?.runId !== pausedRunId) return yield* denied();
    const conflict = () =>
      new BotError({
        code: "conflict",
        message: "This assignment or its checkout has changed. Open the task to review it.",
      });
    if (
      pause.worktreePath &&
      (!checkoutMatches ||
        !pause.branch ||
        !(yield* checkoutMatches(
          pause.worktreePath,
          pause.branch,
          target.assignment.sourceRevision,
        )))
    )
      return yield* conflict();
    const commandId = CommandId.make("resume:" + assignmentChatKey(target) + ":" + pausedRunId);
    const { modelSelection } = task;
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const result = yield* launcher
          .dispatch({
            type: "bot.assignment.resume",
            commandId,
            threadId: target.threadId,
            request,
            modelSelection,
          })
          .pipe(Effect.mapError(conflict));
        if (result.replayed) return;
        const created = result.storedEvents.find(
          ({ event }) => event.type === "run.created",
        )?.event;
        if (created?.type !== "run.created" || created.threadId !== target.childThreadId)
          return yield* conflict();
        if (created.payload.workspacePreparation) {
          yield* launcher.prepareRun({
            commandId,
            threadId: target.childThreadId,
            runId: created.payload.id,
          });
        }
      }),
    );
  });

  const share = Effect.fn("AssignmentChats.share")(function* ({
    target,
    id,
    text,
  }: ShareSideMessage) {
    yield* verify(target);
    const selection = (yield* history.recent(target)).find((message) => message.id === id);
    const original = selection && sideExcerpt(selection);
    if (!original) return yield* denied();
    const itemId = shareId(target, id);
    yield* engine
      .dispatch({
        type: "bot.side-share.record",
        commandId: CommandId.make("record:" + itemId),
        itemId,
        target,
        text,
        edited: original !== text,
      })
      .pipe(Effect.mapError(denied));
    const receipt = yield* engine
      .getTurnItem({ threadId: target.threadId, itemId })
      .pipe(Effect.mapError(denied));
    if (
      receipt?.type !== "system_notice" ||
      receipt.sideShare?.taskId !== target.taskId ||
      receipt.message !== text
    )
      return yield* new BotError({
        code: "conflict",
        message: "This message has already been shared.",
      });
  });

  const receipts = Effect.fn("AssignmentChats.receipts")(function* (target: AssignmentChat) {
    const { turnItems } = yield* engine
      .getThreadRecords(target.threadId, ["turnItems"], {
        turnItemTypes: ["system_notice"],
        turnItemNodeIds: [target.taskId],
      })
      .pipe(Effect.mapError(denied));
    return new Set(
      turnItems
        .filter((item) => item.type === "system_notice" && item.sideShare?.taskId === target.taskId)
        .map((item) => item.id),
    );
  });

  const access = Effect.fn("AssignmentChats.access")(function* (
    target: AssignmentChat,
  ): Effect.fn.Return<SideAccess, BotError> {
    const { task, child, parent } = yield* lookup(target);
    if (
      parent.archivedAt ||
      task.botResultBlocked ||
      !(yield* Effect.isSuccess(bots.requireAssignment(child)))
    )
      return { mode: "archived", turn: null };
    const config = yield* settings.getSettings.pipe(Effect.mapError(denied));
    const enabled = resolveProjectProviderInstanceEnabled(
      config,
      target.assignment.projectId,
      task.providerInstanceId,
    );
    const check =
      enabled && launcher && currentCheck && task.status === "completed"
        ? yield* currentCheck(target)
        : null;
    return {
      ...(check && { check }),
      mode: generation.generateSideReply && recipient(config, task) ? "answer" : "progress",
      turn: enabled && live ? yield* live.current(task) : null,
    };
  });
  const sameAccess = Schema.toEquivalence(SideAccess);
  const observe = (target: AssignmentChat) => {
    const activity = engine.streamDomainEvents.pipe(
      Stream.filter((event) =>
        event.threadId === target.childThreadId
          ? event.type === "run.created" ||
            event.type === "run.updated" ||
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
              event.type === "subagent.updated" ||
              event.type === "checkpoint.captured" ||
              event.type === "runtime-request.updated" ||
              event.type === "run.created" ||
              event.type === "run.updated"),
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
    const shares = engine.streamDomainEvents.pipe(
      Stream.filter(
        (event) =>
          event.threadId === target.threadId &&
          event.type === "turn-item.updated" &&
          event.payload.type === "system_notice" &&
          event.payload.sideShare?.taskId === target.taskId,
      ),
      Stream.mapError(denied),
      Stream.merge(Stream.succeed(null)),
      Stream.mapEffect(() => receipts(target)),
    );
    const transcript = Stream.zipLatestWith(history.observe(target), shares, (messages, shared) =>
      !shared.size
        ? messages
        : messages.map((message): SideExchange =>
            shared.has(shareId(target, message.id)) ? { ...message, shared: true } : message,
          ),
    );
    return Stream.zipLatestWith(updates, transcript, (access, messages) => ({ access, messages }));
  };
  return { post, observe, share, check, resume };
}
