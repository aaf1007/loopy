import { t } from "../strings";
import {
  isOrchestrationV2WorkActive,
  type EnvironmentId,
  type MessageId,
  type OrchestrationV2PlanStep,
  type OrchestrationV2CheckpointFileSummary,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type OrchestrationV2TurnItemStatus,
  type OrchestrationV2UserMessageInputIntent,
  type PlanId,
  type ProjectId,
  type ProviderApprovalDecision,
  type ProviderRequestKind,
  type RuntimeRequestId,
  type ThreadId,
  type TurnItemId,
} from "@t3tools/contracts";
import { classifyToolActivity, collectToolFilePaths } from "@t3tools/shared/toolActivity";
import { formatReadToolLabel, formatSearchToolLabel } from "@t3tools/shared/toolActivityCopy";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadStructureRuntime,
} from "@t3tools/client-runtime/state/thread-execution";
import {
  shouldShowLoadEarlierControl,
  type ThreadHistoryMeta,
} from "@t3tools/client-runtime/state/thread-history-merge";
import {
  createQuestionHistoryProjector,
  derivePendingThreadRequests,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import {
  turnItemNeedsDetailFetch,
  turnItemOutputText,
} from "@t3tools/client-runtime/work-log/item-detail";
import { contextCompactionLabel } from "@t3tools/client-runtime/work-log/presentation";
import * as DateTime from "effect/DateTime";

export interface ReadOnlyTimelineAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
}

export interface ReadOnlyTimelineItemBase {
  readonly id: string;
  readonly sourceThreadId: ThreadId;
  readonly itemId: TurnItemId;
  readonly position: number;
  readonly ordinal: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ReadOnlyUserMessageItem extends ReadOnlyTimelineItemBase {
  readonly kind: "user-message";
  readonly messageId: MessageId;
  readonly text: string;
  readonly inputIntent: OrchestrationV2UserMessageInputIntent;
  readonly attachments: ReadonlyArray<ReadOnlyTimelineAttachment>;
}

export interface ReadOnlyAssistantMessageItem extends ReadOnlyTimelineItemBase {
  readonly kind: "assistant-message";
  readonly messageId: MessageId;
  readonly text: string;
  readonly streaming: boolean;
  readonly phase: string | null;
  readonly delivery: "async" | null;
}

export interface ReadOnlyReasoningItem extends ReadOnlyTimelineItemBase {
  readonly kind: "reasoning";
  readonly text: string;
  readonly streaming: boolean;
}

export interface ReadOnlyToolSummaryItem extends ReadOnlyTimelineItemBase {
  readonly kind: "tool-summary";
  readonly itemType:
    | "command_execution"
    | "file_change"
    | "file_search"
    | "web_search"
    | "dynamic_tool"
    | "subagent"
    | "compaction"
    | "checkpoint"
    | "handoff"
    | "fork"
    | "thread_created";
  readonly title: string;
  readonly status: OrchestrationV2TurnItemStatus;
  readonly isActive: boolean;
  readonly detail: string | null;
  readonly checkpoint?: import("../checkpointDiff").CheckpointRange & {
    readonly files: ReadonlyArray<OrchestrationV2CheckpointFileSummary>;
    readonly count: number;
  };
  readonly changedFiles: ReadonlyArray<string>;
  readonly outputPreview: string | null;
  readonly isOutputOmitted: boolean;
}

export interface ReadOnlyProposedPlanItem extends ReadOnlyTimelineItemBase {
  readonly kind: "proposed-plan";
  readonly planId: PlanId;
  readonly markdown: string;
  readonly streaming: boolean;
}

export interface ReadOnlyTodoListItem extends ReadOnlyTimelineItemBase {
  readonly kind: "todo-list";
  readonly planId: PlanId;
  readonly explanation: string | null;
  readonly steps: ReadonlyArray<OrchestrationV2PlanStep>;
}

export type ReadOnlyPendingRequestQuestion = ThreadPendingUserInput["questions"][number];

export interface ReadOnlyInlineRequestItem extends ReadOnlyTimelineItemBase {
  readonly kind: "request";
  readonly requestType: "approval" | "user_input" | "secret" | "link" | "feedback";
  readonly requestId: string;
  readonly requestKind: ProviderRequestKind | null;
  readonly status: "pending" | "resolved" | "cancelled" | "expired" | "declined" | "failed";
  readonly title: string;
  readonly detail: string | null;
  readonly reason: string | null;
  readonly questions: ReadonlyArray<ReadOnlyPendingRequestQuestion>;
  readonly decision?: ProviderApprovalDecision;
  readonly answers?: Readonly<Record<string, unknown>>;
  readonly respondHint: string | null;
}

export interface ReadOnlyNoticeItem extends ReadOnlyTimelineItemBase {
  readonly kind: "notice";
  readonly itemType:
    | "notification"
    | "system_notice"
    | "error"
    | "run_interrupt_request"
    | "run_interrupt_result";
  readonly tone: "info" | "warning" | "error";
  readonly message: string;
  readonly detail: string | null;
  readonly code: string | null;
}

export type ReadOnlyTimelineItem =
  | ReadOnlyUserMessageItem
  | ReadOnlyAssistantMessageItem
  | ReadOnlyReasoningItem
  | ReadOnlyToolSummaryItem
  | ReadOnlyProposedPlanItem
  | ReadOnlyTodoListItem
  | ReadOnlyInlineRequestItem
  | ReadOnlyNoticeItem;

export type ReadOnlyPendingRequest =
  | {
      readonly kind: "approval";
      readonly requestId: RuntimeRequestId;
      readonly requestKind: ProviderRequestKind;
      readonly createdAt: string;
      readonly title: string;
      readonly detail: string | null;
      readonly reason: string | null;
      readonly options: NonNullable<ThreadPendingApproval["options"]>;
      readonly responseCapability: ThreadPendingApproval["responseCapability"];
      readonly respondHint: string;
    }
  | {
      readonly kind: "user_input";
      readonly requestId: RuntimeRequestId;
      readonly createdAt: string;
      readonly title: string;
      readonly questions: ReadonlyArray<ReadOnlyPendingRequestQuestion>;
      readonly responseCapability: ThreadPendingUserInput["responseCapability"];
      readonly respondHint: string;
    };

export interface ReadOnlyTimelineHistoryState {
  readonly hasMoreHistory: boolean;
  readonly canLoadEarlier: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly historyCursor: string | null;
}

type Thread = OrchestrationV2ThreadProjection["thread"];
export interface ThreadControls {
  readonly instanceId: Thread["modelSelection"]["instanceId"];
  readonly model: string;
  readonly runtimeMode: Thread["runtimeMode"];
  readonly interactionMode: Thread["interactionMode"];
  readonly archived: boolean;
  readonly runId: OrchestrationV2ThreadProjection["runs"][number]["id"] | null;
}
export interface ReadOnlyTimelineSnapshot {
  readonly controls: ThreadControls;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly sequence: number;
  readonly isWorking: boolean;
  readonly activeWorkStartedAt: string | null;
  readonly items: ReadonlyArray<ReadOnlyTimelineItem>;
  readonly pendingRequests: ReadonlyArray<ReadOnlyPendingRequest>;
  readonly history: ReadOnlyTimelineHistoryState;
  readonly updatedAt: string;
}

export interface TimelineItemTextDelta {
  readonly id: string;
  readonly kind: "assistant-message" | "reasoning";
  readonly textDelta: string;
  readonly streaming: boolean;
  readonly updatedAt: string;
  readonly position: number;
}

export interface TimelineMetadataPatch {
  readonly title?: string;
  readonly branch?: string | null;
  readonly worktreePath?: string | null;
  readonly controls?: ThreadControls;
  readonly sequence?: number;
  readonly isWorking?: boolean;
  readonly activeWorkStartedAt?: string | null;
  readonly pendingRequests?: ReadonlyArray<ReadOnlyPendingRequest>;
  readonly history?: ReadOnlyTimelineHistoryState;
  readonly updatedAt?: string;
}

export type TimelineUpdatePatch =
  | { readonly kind: "noop" }
  | { readonly kind: "reset"; readonly snapshot: ReadOnlyTimelineSnapshot }
  | {
      readonly kind: "patch";
      readonly threadId: ThreadId;
      readonly environmentId: EnvironmentId;
      readonly prependedItems: ReadonlyArray<ReadOnlyTimelineItem>;
      readonly appendedItems: ReadonlyArray<ReadOnlyTimelineItem>;
      readonly updatedItems: ReadonlyArray<ReadOnlyTimelineItem>;
      readonly textDeltas: ReadonlyArray<TimelineItemTextDelta>;
      readonly removedItemIds: ReadonlyArray<string>;
      readonly metadata: TimelineMetadataPatch;
    };

const MAX_TOOL_OUTPUT_PREVIEW_CHARS = 320;

function formatRespondHint(
  kind: "approval" | "user_input" | "secret" | "link" | "feedback",
  environmentLabel?: string | null,
): string {
  const destination = environmentLabel?.trim()
    ? `Loopy (${environmentLabel.trim()})`
    : t("Loopy desktop or web");
  switch (kind) {
    case "approval":
      return t("Approve or decline in {0}.", destination);
    case "user_input":
      return t("Answer this question in {0}.", destination);
    case "secret":
      return t("Provide this secret in {0}.", destination);
    case "link":
      return t("Review this environment link request in {0}.", destination);
    case "feedback":
      return t("Review this feedback request in {0}.", destination);
  }
}

function truncateText(value: string | null | undefined, maxLength: number): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, maxLength - 1).trimEnd()}…`;
}

function approvalKindTitle(requestKind: ProviderRequestKind): string {
  switch (requestKind) {
    case "command":
      return t("Command approval required");
    case "file-change":
      return t("File change approval required");
    case "file-read":
      return t("File read approval required");
    default:
      return t("Approval required");
  }
}

function summarizeDynamicTool(
  item: Extract<OrchestrationV2TurnItem, { readonly type: "dynamic_tool" }>,
): { readonly title: string; readonly detail: string | null; readonly changedFiles: string[] } {
  const toolName = item.toolName ?? t("Tool call");
  const inputRecord =
    item.input !== null && typeof item.input === "object" && !Array.isArray(item.input)
      ? (item.input as Record<string, unknown>)
      : undefined;
  const data = {
    toolName,
    ...inputRecord,
    input: item.input,
  };
  const action = classifyToolActivity({
    itemType: item.type,
    title: toolName,
    data,
  });
  const files = collectToolFilePaths(data);
  if (action === "read" && files.length > 0) {
    return {
      title: formatReadToolLabel(files[0]!, files.length - 1),
      detail: toolName,
      changedFiles: files,
    };
  }
  if (action === "search") {
    return {
      title: formatSearchToolLabel(data) ?? toolName,
      detail: toolName,
      changedFiles: files,
    };
  }
  return {
    title: toolName,
    detail: files.length > 0 ? files.join(", ") : null,
    changedFiles: files,
  };
}

function projectTurnItem(
  row: OrchestrationV2ProjectedTurnItem,
  runtimeRequestsById: ReadonlyMap<
    RuntimeRequestId,
    OrchestrationV2ThreadProjection["runtimeRequests"][number]
  >,
  checkpoints: ReadonlyMap<string, OrchestrationV2ThreadProjection["checkpoints"][number]>,
  environmentLabel?: string | null,
): ReadOnlyTimelineItem {
  const { item } = row;
  const base: ReadOnlyTimelineItemBase = {
    id: `${row.sourceThreadId}:${row.sourceItemId}`,
    sourceThreadId: row.sourceThreadId,
    itemId: row.sourceItemId,
    position: row.position,
    ordinal: item.ordinal,
    createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
    updatedAt: DateTime.formatIso(item.updatedAt),
  };

  switch (item.type) {
    case "user_message":
      return {
        ...base,
        kind: "user-message",
        messageId: item.messageId,
        text: item.text,
        inputIntent: item.inputIntent,
        attachments: item.attachments.map((attachment) => ({
          id: attachment.id,
          name: attachment.name,
          mimeType: attachment.mimeType,
        })),
      };

    case "assistant_message":
      return {
        ...base,
        kind: "assistant-message",
        messageId: item.messageId,
        text: item.text,
        streaming: item.streaming,
        phase: item.phase ?? null,
        delivery: item.delivery ?? null,
      };

    case "reasoning":
      return {
        ...base,
        kind: "reasoning",
        text: item.text,
        streaming: item.streaming,
      };

    case "proposed_plan":
      return {
        ...base,
        kind: "proposed-plan",
        planId: item.planId,
        markdown: item.markdown,
        streaming: item.streaming,
      };

    case "todo_list":
      return {
        ...base,
        kind: "todo-list",
        planId: item.planId,
        explanation: item.explanation ?? null,
        steps: item.steps,
      };

    case "command_execution": {
      const displayCommand =
        commandDisplayText(item.input) || item.input.trim() || t("Run command");
      const exitDetail = item.exitCode !== undefined ? t("Exit code {0}", item.exitCode) : null;
      return {
        ...base,
        kind: "tool-summary",
        itemType: "command_execution",
        title: displayCommand,
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: exitDetail,
        changedFiles: [],
        outputPreview: truncateText(turnItemOutputText(item), MAX_TOOL_OUTPUT_PREVIEW_CHARS),
        isOutputOmitted: turnItemNeedsDetailFetch(item),
      };
    }

    case "file_change": {
      const stats: string[] = [];
      if (item.additions !== undefined) stats.push(`+${item.additions}`);
      if (item.deletions !== undefined) stats.push(`-${item.deletions}`);
      const changedFiles = item.changes?.length
        ? item.changes.map((change) => change.path)
        : [item.fileName];
      return {
        ...base,
        kind: "tool-summary",
        itemType: "file_change",
        title: t("Edited {0}", item.fileName),
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: stats.length > 0 ? stats.join(" / ") : null,
        changedFiles,
        outputPreview: null,
        isOutputOmitted: false,
      };
    }

    case "file_search": {
      const count = item.results?.length ?? 0;
      const searchLabel =
        formatSearchToolLabel(item.pattern ? { pattern: item.pattern } : undefined) ??
        t("Searched files");
      return {
        ...base,
        kind: "tool-summary",
        itemType: "file_search",
        title: searchLabel,
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: count > 0 ? t(count === 1 ? "{0} match" : "{0} matches", count) : null,
        changedFiles: item.results?.map((result) => result.fileName) ?? [],
        outputPreview: truncateText(turnItemOutputText(item), MAX_TOOL_OUTPUT_PREVIEW_CHARS),
        isOutputOmitted: false,
      };
    }

    case "web_search": {
      const query = item.patterns?.join(", ");
      const count = item.results?.length ?? 0;
      return {
        ...base,
        kind: "tool-summary",
        itemType: "web_search",
        title: query ? t("Searched web for {0}", query) : t("Searched web"),
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: count > 0 ? t(count === 1 ? "{0} result" : "{0} results", count) : null,
        changedFiles: [],
        outputPreview: truncateText(turnItemOutputText(item), MAX_TOOL_OUTPUT_PREVIEW_CHARS),
        isOutputOmitted: false,
      };
    }

    case "dynamic_tool": {
      const summary = summarizeDynamicTool(item);
      return {
        ...base,
        kind: "tool-summary",
        itemType: "dynamic_tool",
        title: summary.title,
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: summary.detail,
        changedFiles: summary.changedFiles,
        outputPreview: truncateText(turnItemOutputText(item), MAX_TOOL_OUTPUT_PREVIEW_CHARS),
        isOutputOmitted: turnItemNeedsDetailFetch(item),
      };
    }

    case "subagent":
      return {
        ...base,
        kind: "tool-summary",
        itemType: "subagent",
        title: truncateText(item.prompt, 96) ?? t("Subagent task"),
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: item.progress?.trim() || truncateText(item.result, 160),
        changedFiles: [],
        outputPreview: null,
        isOutputOmitted: false,
      };

    case "compaction":
      return {
        ...base,
        kind: "tool-summary",
        itemType: "compaction",
        title: contextCompactionLabel(item),
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: truncateText(item.summary, 160),
        changedFiles: [],
        outputPreview: null,
        isOutputOmitted: false,
      };

    case "checkpoint": {
      const checkpoint = checkpoints.get(item.checkpointId);
      const files = checkpoint?.files ?? item.files;
      const fileCount = checkpoint?.filesTotal?.count ?? item.filesTotal?.count ?? files.length;
      const ready =
        checkpoint?.status === "ready" &&
        checkpoint.scopeId === item.scopeId &&
        checkpoint.threadId === row.sourceThreadId &&
        checkpoint.appRunOrdinal !== null;
      return {
        ...base,
        kind: "tool-summary",
        itemType: "checkpoint",
        title:
          fileCount > 0
            ? t(fileCount === 1 ? "Checkpoint ({0} file)" : "Checkpoint ({0} files)", fileCount)
            : t("Checkpoint"),
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        ...(ready
          ? {
              checkpoint: {
                ref: checkpoint.ref,
                ordinal: checkpoint.ordinalWithinScope,
                files,
                count: fileCount,
              },
            }
          : {}),
        detail: !ready
          ? t("Exact snapshots unavailable.")
          : fileCount > files.length
            ? t("Showing {0} of {1} files. The list is truncated.", files.length, fileCount)
            : null,
        changedFiles: ready ? [] : files.map((file) => file.path),
        outputPreview: null,
        isOutputOmitted: false,
      };
    }

    case "handoff":
      return {
        ...base,
        kind: "tool-summary",
        itemType: "handoff",
        title: item.toModel ? t("Switched model to {0}", item.toModel) : t("Context handoff"),
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: truncateText(item.summary, 160),
        changedFiles: [],
        outputPreview: null,
        isOutputOmitted: false,
      };

    case "fork":
      return {
        ...base,
        kind: "tool-summary",
        itemType: "fork",
        title: t("Forked thread"),
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: null,
        changedFiles: [],
        outputPreview: null,
        isOutputOmitted: false,
      };

    case "thread_created":
      return {
        ...base,
        kind: "tool-summary",
        itemType: "thread_created",
        title: t("Created thread ({0})", item.targetModel),
        status: item.status,
        isActive: isOrchestrationV2WorkActive(item.status),
        detail: null,
        changedFiles: [],
        outputPreview: null,
        isOutputOmitted: false,
      };

    case "approval_request": {
      const request = runtimeRequestsById.get(item.requestId);
      const status =
        request?.status ?? (isOrchestrationV2WorkActive(item.status) ? "pending" : "resolved");
      return {
        ...base,
        kind: "request",
        requestType: "approval",
        requestId: item.requestId,
        requestKind: item.requestKind,
        ...(request?.decision && { decision: request.decision }),
        status,
        title: approvalKindTitle(item.requestKind),
        detail: item.prompt?.trim() || null,
        reason: item.reason?.trim() || null,
        questions: [],
        respondHint: status === "pending" ? formatRespondHint("approval", environmentLabel) : null,
      };
    }

    case "user_input_request": {
      const request = runtimeRequestsById.get(item.requestId);
      const status =
        request?.status ??
        (item.questionAnswer !== undefined
          ? "resolved"
          : isOrchestrationV2WorkActive(item.status)
            ? "pending"
            : "resolved");
      return {
        ...base,
        kind: "request",
        requestType: "user_input",
        answers: item.questionAnswer?.answers ?? request?.answers ?? {},
        requestId: item.requestId,
        requestKind: null,
        status,
        title: item.questions[0]?.header || t("Input required"),
        detail: item.questions[0]?.question || null,
        reason: null,
        questions: item.questions.map((question) => ({
          id: question.id,
          header: question.header,
          question: question.question,
          multiSelect: question.multiSelect ?? false,
          options: question.options,
        })),
        respondHint:
          status === "pending" ? formatRespondHint("user_input", environmentLabel) : null,
      };
    }

    case "secret_request": {
      const status = item.secretStatus === "saved" ? "resolved" : item.secretStatus;
      return {
        ...base,
        kind: "request",
        requestType: "secret",
        requestId: item.id,
        requestKind: null,
        status,
        title: t("Secret requested: {0}", item.label),
        detail: item.reason.trim() || null,
        reason: null,
        questions: [],
        respondHint: status === "pending" ? formatRespondHint("secret", environmentLabel) : null,
      };
    }

    case "link_request": {
      const status = item.linkStatus === "linked" ? "resolved" : item.linkStatus;
      return {
        ...base,
        kind: "request",
        requestType: "link",
        requestId: item.id,
        requestKind: null,
        status,
        title: item.label
          ? t("Link environment: {0}", item.label)
          : t("Environment link requested"),
        detail: item.reason.trim() || null,
        reason: item.failure?.trim() || null,
        questions: [],
        respondHint: status === "pending" ? formatRespondHint("link", environmentLabel) : null,
      };
    }

    case "feedback_request": {
      const status = item.feedbackStatus === "sent" ? "resolved" : item.feedbackStatus;
      return {
        ...base,
        kind: "request",
        requestType: "feedback",
        requestId: item.id,
        requestKind: null,
        status,
        title: item.preview.subject || t("Feedback approval requested"),
        detail: truncateText(item.preview.actual || item.preview.expected, 200),
        reason: null,
        questions: [],
        respondHint: status === "pending" ? formatRespondHint("feedback", environmentLabel) : null,
      };
    }

    case "notification":
      return {
        ...base,
        kind: "notice",
        itemType: "notification",
        tone: item.outcome === "failed" ? "error" : "info",
        message: item.summary,
        detail: item.detail?.trim() || null,
        code: null,
      };

    case "system_notice":
      return {
        ...base,
        kind: "notice",
        itemType: "system_notice",
        tone: item.level === "error" ? "error" : item.level === "warning" ? "warning" : "info",
        message: item.message,
        detail: null,
        code: null,
      };

    case "error":
      return {
        ...base,
        kind: "notice",
        itemType: "error",
        tone: "error",
        message: item.failure.message,
        detail: null,
        code: item.failure.code ?? null,
      };

    case "run_interrupt_request":
      return {
        ...base,
        kind: "notice",
        itemType: "run_interrupt_request",
        tone: "warning",
        message: item.message,
        detail: null,
        code: null,
      };

    case "run_interrupt_result":
      return {
        ...base,
        kind: "notice",
        itemType: "run_interrupt_result",
        tone: "info",
        message: item.message,
        detail: null,
        code: null,
      };
  }
}

export interface ReadOnlyTimelineProjector {
  readonly project: (input: {
    readonly environmentId: EnvironmentId;
    readonly projection: OrchestrationV2ThreadProjection;
    readonly sequence: number;
    readonly history: ThreadHistoryMeta;
    readonly environmentLabel?: string | null;
  }) => ReadOnlyTimelineSnapshot;
}

/**
 * Creates a stateful projector that reuses Loopy's question-history overlay and
 * pending-request derivation over `OrchestrationV2ThreadProjection`.
 */
export function createReadOnlyTimelineProjector(): ReadOnlyTimelineProjector {
  const projectQuestionHistory = createQuestionHistoryProjector();

  return {
    project(input) {
      const { environmentId, projection, sequence, history, environmentLabel } = input;
      const visibleItems = projectQuestionHistory(projection);
      const runtimeRequestsById = new Map(
        projection.runtimeRequests.map((request) => [request.id, request] as const),
      );

      const checkpoints = new Map(
        projection.checkpoints
          .filter((c) => c.threadId === projection.thread.id)
          .map((c) => [c.id, c]),
      );
      const items = visibleItems.map((row) =>
        projectTurnItem(row, runtimeRequestsById, checkpoints, environmentLabel),
      );
      const pending = derivePendingThreadRequests(projection);
      const pendingRequests: ReadOnlyPendingRequest[] = [
        ...pending.approvals.map((approval) => ({
          kind: "approval" as const,
          requestId: approval.requestId,
          requestKind: approval.requestKind,
          createdAt: approval.createdAt,
          title: approvalKindTitle(approval.requestKind),
          detail: approval.detail ?? null,
          reason: approval.reason ?? null,
          options: approval.options ?? [
            { decision: "decline" as const, label: t("Decline") },
            { decision: "accept" as const, label: t("Approve once") },
          ],
          responseCapability: approval.responseCapability,
          respondHint: formatRespondHint("approval", environmentLabel),
        })),
        ...pending.userInputs.map((userInput) => ({
          kind: "user_input" as const,
          requestId: userInput.requestId,
          createdAt: userInput.createdAt,
          title: userInput.questions[0]?.header || t("Input required"),
          questions: userInput.questions,
          responseCapability: userInput.responseCapability,
          respondHint: formatRespondHint("user_input", environmentLabel),
        })),
      ];

      const activityRun = deriveThreadActivityRun(projection);
      const runtime = deriveThreadStructureRuntime(projection);
      const runlessWorkStartedAt = deriveRunlessWorkStartedAt(projection);
      const isWorking = threadRuntimeIsActive(runtime) || runlessWorkStartedAt !== null;
      const activeWorkStartedAt =
        activityRun?.startedAt ??
        activityRun?.requestedAt ??
        runtime?.activityStartedAt ??
        runlessWorkStartedAt;

      return {
        environmentId,
        controls: {
          instanceId: projection.thread.modelSelection.instanceId,
          model: projection.thread.modelSelection.model,
          runtimeMode: projection.thread.runtimeMode,
          interactionMode: projection.thread.interactionMode,
          archived: projection.thread.archivedAt !== null,
          runId: runtime?.activeRunId ?? null,
        },
        projectId: projection.thread.projectId,
        threadId: projection.thread.id,
        title: projection.thread.title.trim() || t("Untitled thread"),
        branch: projection.thread.branch,
        worktreePath: projection.thread.worktreePath,
        sequence,
        isWorking,
        activeWorkStartedAt: activeWorkStartedAt ?? null,
        items,
        pendingRequests,
        history: {
          hasMoreHistory: history.hasMoreHistory,
          canLoadEarlier: shouldShowLoadEarlierControl(history),
          loading: history.loading,
          error: history.error,
          historyCursor: history.historyCursor,
        },
        updatedAt: DateTime.formatIso(projection.updatedAt),
      };
    },
  };
}

function stableJsonEqual(left: unknown, right: unknown): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

function sameTimelineItem(left: ReadOnlyTimelineItem, right: ReadOnlyTimelineItem): boolean {
  if (left === right) return true;
  if (left.id !== right.id || left.kind !== right.kind || left.position !== right.position) {
    return false;
  }
  return stableJsonEqual(left, right);
}

function extractTextDelta(
  previous: ReadOnlyTimelineItem,
  next: ReadOnlyTimelineItem,
): TimelineItemTextDelta | null {
  if (
    previous.id !== next.id ||
    previous.kind !== next.kind ||
    (previous.kind !== "assistant-message" && previous.kind !== "reasoning")
  ) {
    return null;
  }
  if (
    previous.kind === "assistant-message" &&
    next.kind === "assistant-message" &&
    previous.messageId === next.messageId &&
    previous.phase === next.phase &&
    previous.delivery === next.delivery &&
    previous.createdAt === next.createdAt &&
    previous.ordinal === next.ordinal &&
    next.text.startsWith(previous.text) &&
    (next.text.length > previous.text.length || previous.streaming !== next.streaming)
  ) {
    return {
      id: next.id,
      kind: "assistant-message",
      textDelta: next.text.slice(previous.text.length),
      streaming: next.streaming,
      updatedAt: next.updatedAt,
      position: next.position,
    };
  }
  if (
    previous.kind === "reasoning" &&
    next.kind === "reasoning" &&
    previous.createdAt === next.createdAt &&
    previous.ordinal === next.ordinal &&
    next.text.startsWith(previous.text) &&
    (next.text.length > previous.text.length || previous.streaming !== next.streaming)
  ) {
    return {
      id: next.id,
      kind: "reasoning",
      textDelta: next.text.slice(previous.text.length),
      streaming: next.streaming,
      updatedAt: next.updatedAt,
      position: next.position,
    };
  }
  return null;
}

function diffMetadata(
  previous: ReadOnlyTimelineSnapshot,
  next: ReadOnlyTimelineSnapshot,
): TimelineMetadataPatch {
  const metadata: {
    title?: string;
    branch?: string | null;
    worktreePath?: string | null;
    controls?: ThreadControls;
    sequence?: number;
    isWorking?: boolean;
    activeWorkStartedAt?: string | null;
    pendingRequests?: ReadonlyArray<ReadOnlyPendingRequest>;
    history?: ReadOnlyTimelineHistoryState;
    updatedAt?: string;
  } = {};

  if (previous.title !== next.title) metadata.title = next.title;
  if (previous.branch !== next.branch) metadata.branch = next.branch;
  if (previous.worktreePath !== next.worktreePath) metadata.worktreePath = next.worktreePath;
  if (!stableJsonEqual(previous.controls, next.controls)) metadata.controls = next.controls;
  if (previous.sequence !== next.sequence) metadata.sequence = next.sequence;
  if (previous.isWorking !== next.isWorking) metadata.isWorking = next.isWorking;
  if (previous.activeWorkStartedAt !== next.activeWorkStartedAt) {
    metadata.activeWorkStartedAt = next.activeWorkStartedAt;
  }
  if (!stableJsonEqual(previous.pendingRequests, next.pendingRequests)) {
    metadata.pendingRequests = next.pendingRequests;
  }
  if (!stableJsonEqual(previous.history, next.history)) {
    metadata.history = next.history;
  }
  if (previous.updatedAt !== next.updatedAt) metadata.updatedAt = next.updatedAt;
  return metadata;
}

/**
 * Computes a minimal incremental update from `previous` to `next`.
 * Emits a `patch` for prepended older history, appended tail items, and in-place
 * streaming or status updates; falls back to `reset` on thread switch or middle reorder.
 */
export function diffTimelineSnapshots(
  previous: ReadOnlyTimelineSnapshot | null,
  next: ReadOnlyTimelineSnapshot,
): TimelineUpdatePatch {
  if (
    previous === null ||
    previous.environmentId !== next.environmentId ||
    previous.threadId !== next.threadId
  ) {
    return { kind: "reset", snapshot: next };
  }

  const metadata = diffMetadata(previous, next);
  const metadataChanged = Object.keys(metadata).length > 0;

  if (previous.items.length === 0 && next.items.length === 0) {
    return metadataChanged
      ? {
          kind: "patch",
          environmentId: next.environmentId,
          threadId: next.threadId,
          prependedItems: [],
          appendedItems: [],
          updatedItems: [],
          textDeltas: [],
          removedItemIds: [],
          metadata,
        }
      : { kind: "noop" };
  }

  if (previous.items.length === 0) {
    return {
      kind: "patch",
      environmentId: next.environmentId,
      threadId: next.threadId,
      prependedItems: [],
      appendedItems: next.items,
      updatedItems: [],
      textDeltas: [],
      removedItemIds: [],
      metadata,
    };
  }

  const nextIndexById = new Map(next.items.map((item, index) => [item.id, index] as const));
  const previousIndexById = new Map(previous.items.map((item, index) => [item.id, index] as const));

  // Locate the contiguous retained overlap in `next`.
  let firstRetainedNextIndex = -1;
  let lastRetainedNextIndex = -1;
  let lastMatchedPrevIndex = -1;
  const removedItemIds: string[] = [];

  for (let prevIndex = 0; prevIndex < previous.items.length; prevIndex += 1) {
    const prevItem = previous.items[prevIndex]!;
    const nextIndex = nextIndexById.get(prevItem.id);
    if (nextIndex === undefined) {
      removedItemIds.push(prevItem.id);
      continue;
    }
    if (nextIndex < lastRetainedNextIndex) {
      // Relative order changed; send a clean reset.
      return { kind: "reset", snapshot: next };
    }
    if (firstRetainedNextIndex === -1) firstRetainedNextIndex = nextIndex;
    lastRetainedNextIndex = nextIndex;
    lastMatchedPrevIndex = prevIndex;
  }

  if (lastMatchedPrevIndex === -1) {
    return { kind: "reset", snapshot: next };
  }

  // Ensure no new item was inserted in the middle between retained items.
  const retainedCount = previous.items.length - removedItemIds.length;
  if (lastRetainedNextIndex - firstRetainedNextIndex + 1 !== retainedCount) {
    return { kind: "reset", snapshot: next };
  }

  const prependedItems = next.items.slice(0, firstRetainedNextIndex);
  const appendedItems = next.items.slice(lastRetainedNextIndex + 1);
  const updatedItems: ReadOnlyTimelineItem[] = [];
  const textDeltas: TimelineItemTextDelta[] = [];

  for (let nextIndex = firstRetainedNextIndex; nextIndex <= lastRetainedNextIndex; nextIndex += 1) {
    const nextItem = next.items[nextIndex]!;
    const prevIndex = previousIndexById.get(nextItem.id)!;
    const prevItem = previous.items[prevIndex]!;
    if (sameTimelineItem(prevItem, nextItem)) continue;

    // Position shifts caused solely by prepending older items are implied by `prependedItems`.
    if (
      prependedItems.length > 0 &&
      prevItem.position + prependedItems.length === nextItem.position &&
      sameTimelineItem({ ...prevItem, position: nextItem.position }, nextItem)
    ) {
      continue;
    }

    const delta = extractTextDelta(prevItem, nextItem);
    if (delta !== null) {
      textDeltas.push(delta);
    } else {
      updatedItems.push(nextItem);
    }
  }

  if (
    !metadataChanged &&
    prependedItems.length === 0 &&
    appendedItems.length === 0 &&
    updatedItems.length === 0 &&
    textDeltas.length === 0 &&
    removedItemIds.length === 0
  ) {
    return { kind: "noop" };
  }

  return {
    kind: "patch",
    environmentId: next.environmentId,
    threadId: next.threadId,
    prependedItems,
    appendedItems,
    updatedItems,
    textDeltas,
    removedItemIds,
    metadata,
  };
}

export { applyTimelineUpdatePatch } from "./applyPatch.ts";
