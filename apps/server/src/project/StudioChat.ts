import {
  CommandId,
  MessageId,
  parseGoalCommand,
  selectedStudioId,
  studioWorkflowName,
  type StudioRunError,
  ThreadId,
  type OrchestrationV2Command,
  type ProjectId,
  type StudioStartInput,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as SqlClient from "effect/sql/SqlClient";

import { validateAttachmentLimits } from "../orchestration-v2/AttachmentClaims.ts";
import { isNativeMaintenanceCommand } from "../orchestration-v2/CommandPolicy.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../orchestration-v2/ThreadMessageIntake.ts";
import * as StudioLibrary from "./StudioLibrary.ts";
import * as StudioRuns from "./StudioRuns.ts";
import { unavailable } from "./StudioSnapshot.ts";

type Message = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;
type ChatInput = Pick<Message, "text" | "attachments">;
const isRequest = (message: ChatInput) =>
  !isNativeMaintenanceCommand(message) && !parseGoalCommand(message);

// Only the client intake uses this adapter. Steps, scheduled tasks, and provider continuations
// dispatch directly, even when an agent step continues the original conversation.
export const make = Effect.fn("StudioChat.make")(function* (permissions: {
  canReadFiles: boolean;
  managesProviders: boolean;
}) {
  const library = yield* StudioLibrary.StudioLibrary;
  const runs = yield* StudioRuns.StudioRuns;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const intake =
    yield* Effect.context<
      Effect.Services<ReturnType<typeof ThreadMessageIntake.dispatchCommand>>
    >();

  const select = Effect.fn("StudioChat.select")(function* (
    commandId: CommandId,
    thread: { threadId?: ThreadId; projectId?: ProjectId },
    message: ChatInput,
  ) {
    const hash = yield* digest
      .digest(Digest.sha256, new TextEncoder().encode(commandId))
      .pipe(Effect.mapError(() => unavailable("Could not identify this send.")));
    const requestId = "chat_" + Hex.encode(hash);
    const threadId = thread.threadId ?? ThreadId.make(requestId);
    // A replay belongs to the revision accepted with this command, even after opting out.
    const [row] = yield* sql<{
      project_id: ProjectId;
      workflow_id: string | null;
      revision: number | null;
      active: number;
      configured: number;
    }>`
      SELECT p.project_id, r.workflow_id, r.revision,
        EXISTS (
          SELECT 1 FROM studio_run_inputs s JOIN workflow_runs w ON w.idempotency_key=s.snapshot_id
          WHERE s.project_id=p.project_id AND s.thread_id=${threadId}
            AND w.workflow=${studioWorkflowName} AND w.ended_at IS NULL
        ) AS active,
        EXISTS (
          SELECT 1 FROM studio_choices c WHERE c.project_id=p.project_id AND c.thread_id IN ('',${threadId})
        ) AS configured
      FROM projection_projects p LEFT JOIN studio_run_inputs r ON r.snapshot_id=${requestId}
      WHERE p.project_id=COALESCE(${thread.projectId ?? null}, (SELECT project_id FROM orchestration_v2_projection_threads WHERE thread_id=${threadId}))
        AND (r.snapshot_id IS NOT NULL OR NOT EXISTS (
          SELECT 1 FROM orchestration_command_receipts WHERE command_id=${commandId}
        ))
    `.pipe(Effect.mapError(() => unavailable("Could not read the workflow choice.")));
    if (!row) return null;
    const projectId = row.project_id;
    const request =
      message.text.trim() || (message.attachments.length ? "See the attached files." : "");
    const base = { projectId, threadId, requestId, request };
    if (row.workflow_id && row.revision)
      return { ...base, id: row.workflow_id, revision: row.revision };
    if (row.active)
      return yield* unavailable(
        "Finish or cancel the current workflow in this conversation first.",
      );
    if (!row.configured) return null;
    const prefs = yield* library.preferences({ projectId, threadId });
    const id = selectedStudioId(prefs);
    if (!id) return null;
    if (!prefs.effective || prefs.effective.archived)
      return yield* unavailable(
        "This workflow is unavailable. Restore it, choose another, or select No workflow.",
      );
    if (!request || request.length > 32000)
      return yield* unavailable("Send a workflow request of up to 32,000 characters.");
    return { ...base, id, revision: prefs.effective.revision };
  });

  const send = Effect.fn("StudioChat.send")(function* (
    input: StudioStartInput,
    command: Message,
    prepareThread?: () => Effect.Effect<void, StudioRunError>,
  ) {
    let accepted: number | undefined;
    const accept = Effect.fn("StudioChat.record")(function* () {
      const receipt = yield* ThreadMessageIntake.dispatchCommand(
        { ...command, dispatchMode: { type: "studio_request" } },
        permissions,
      ).pipe(
        Effect.provide(intake),
        Effect.mapError((error) =>
          unavailable(
            error._tag === "AttachmentClaimError"
              ? error.message
              : "The conversation could not accept the workflow request.",
          ),
        ),
      );
      const message = receipt.storedEvents.find(
        ({ event }) => event.type === "message.updated",
      )?.event;
      if (message?.type !== "message.updated" || message.payload.id !== command.messageId)
        return yield* unavailable("Could not record the workflow request.");
      accepted = receipt.sequence;
      const { attachments, context } = message.payload;
      return { attachments, context };
    });
    yield* runs.start(input, {
      canReadFiles: permissions.canReadFiles,
      chat: {
        ...(prepareThread ? { prepareThread } : {}),
        ...(command.modelSelection ? { model: command.modelSelection } : {}),
        ...(command.freshContext ? { freshContext: true } : {}),
        accept,
      },
    });
    const sequence =
      accepted ??
      (yield* threads
        .getThreadEventSequence(command.threadId)
        .pipe(Effect.mapError(() => unavailable("Could not read the conversation."))));
    return { sequence, replayed: accepted === undefined };
  }, Effect.uninterruptible);

  const dispatchCommand = Effect.fn("StudioChat.dispatchCommand")(function* (
    command: OrchestrationV2Command,
  ) {
    if (command.type === "message.dispatch") {
      if (command.dispatchMode.type === "studio_request")
        return yield* unavailable("Workflow requests must start through chat.");
      if (
        command.dispatchMode.type !== "steer_active" &&
        command.dispatchMode.type !== "restart_active" &&
        !command.idleCompaction &&
        !command.notification &&
        !command.guestMessageId &&
        !command.manualContinuationOfRunId &&
        !command.restartContinuationOfRunId &&
        !command.usageLimitContinuationOfRunId &&
        !command.steerFollowUpOfRunId &&
        !command.sourcePlanRef &&
        !command.delegatedCompletion &&
        isRequest(command)
      ) {
        const selected = yield* select(command.commandId, command, command);
        if (selected) return yield* send(selected, command);
      }
    }
    return yield* ThreadMessageIntake.dispatchCommand(command, permissions);
  });

  const launchThread = Effect.fn("StudioChat.launchThread")(function* (
    input: ThreadLaunch.ThreadLaunchInput,
  ) {
    const { initialMessage, ...draft } = input;
    if (!initialMessage || !isRequest(initialMessage))
      return yield* ThreadMessageIntake.launchThread(input);
    const selected = yield* select(input.commandId, input, initialMessage);
    if (!selected) return yield* ThreadMessageIntake.launchThread(input);
    const threadId = selected.threadId;
    const prepareThread = Effect.fn("StudioChat.prepareThread")(function* () {
      yield* validateAttachmentLimits(initialMessage.attachments).pipe(
        Effect.mapError((error) => unavailable(error.message)),
      );
      const launched = yield* launches
        .launch({
          ...draft,
          commandId: CommandId.make(input.commandId + ":studio-draft"),
          threadId,
          awaitWorkspacePreparation: true,
        })
        .pipe(Effect.mapError((error) => unavailable(error.message)));
      if (launched.threadId !== threadId)
        return yield* unavailable("The original conversation could not be restored.");
      if (input.workspaceStrategy.type === "worktree" && !launched.projection.thread.worktreePath)
        return yield* unavailable("Finish preparing the worktree before starting this workflow.");
    });
    const receipt = yield* send(
      selected,
      {
        type: "message.dispatch",
        threadId,
        commandId: input.commandId,
        messageId: initialMessage.messageId ?? MessageId.make(selected.requestId),
        text: initialMessage.text,
        attachments: initialMessage.attachments,
        context: initialMessage.context,
        modelSelection: input.modelSelection,
        createdBy: input.createdBy,
        creationSource: input.creationSource,
        dispatchMode: { type: "studio_request" },
      },
      prepareThread,
    );
    const projection = yield* threads
      .getThreadProjection(threadId)
      .pipe(Effect.mapError(() => unavailable("Could not reload the conversation.")));
    return { threadId, projection, resumed: receipt.replayed, sequence: receipt.sequence };
  });
  return { dispatchCommand, launchThread };
});
