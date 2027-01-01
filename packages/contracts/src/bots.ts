import * as Schema from "effect/Schema";
import {
  CheckpointId,
  IsoDateTime,
  MessageId,
  NodeId,
  PositiveInt,
  ProjectId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { SecretReference } from "./secretReference.ts";

const Id = Schema.String.check(Schema.isUUID());
export const MAX_BOT_LABEL_LENGTH = 64;
const Label = TrimmedNonEmptyString.check(
  Schema.isMaxLength(MAX_BOT_LABEL_LENGTH),
  Schema.isPattern(/^[^\r\n]+$/),
);
const ToolName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[a-zA-Z0-9_.-]+$/),
);
const NoteText = TrimmedNonEmptyString.check(Schema.isMaxLength(12_000));
const Revision = { id: Id, revision: PositiveInt };
const teamScope = { leadId: Schema.optionalKey(Id) };
export const BotMembership = Schema.Struct({ leadId: Id, role: Label });
export type BotMembership = typeof BotMembership.Type;
export const BotRead = Schema.Struct({ id: Id, ...teamScope });
export const BotSelection = Schema.Struct({
  ...BotRead.fields,
  home: Schema.Boolean,
  connectorAccess: Schema.optionalKey(Schema.Literal("none")),
});
export type BotSelection = typeof BotSelection.Type;
/** A bot's Home, its one ongoing chat: Bots opens it, so thread lists leave it out. */
export const isBotHome = (value: { readonly bot?: BotSelection | undefined }): boolean =>
  value.bot?.home === true;
export const BotBinding = Schema.Struct({
  ...BotSelection.fields,
  revision: PositiveInt,
  projectId: Schema.NullOr(ProjectId),
});
export type BotBinding = typeof BotBinding.Type;

export const TeamMemberRef = Schema.Struct(Revision);
export type TeamMemberRef = typeof TeamMemberRef.Type;
export const BotAssignmentMember = Schema.Struct({ ...Revision, name: Label, role: Label });
export type BotAssignmentMember = typeof BotAssignmentMember.Type;
export const MAX_AUTOMATIC_ASSIGNMENTS = 3;
export const BotAssignment = Schema.Struct({
  lead: TeamMemberRef,
  projectId: ProjectId,
  sourceRevision: Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)),
  automatic: Schema.Boolean,
  member: Schema.optionalKey(BotAssignmentMember),
});
export type BotAssignment = typeof BotAssignment.Type;

export const AssignmentSnapshot = Schema.Struct({
  runId: RunId,
  checkpointId: CheckpointId,
  sourceRevision: BotAssignment.fields.sourceRevision,
  revision: BotAssignment.fields.sourceRevision,
  files: Schema.optionalKey(
    Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(160))).check(Schema.isMaxLength(8)),
  ),
});
export type AssignmentSnapshot = typeof AssignmentSnapshot.Type;

const TestRunner = Schema.Literals(["Vitest", "Node.js", "pytest"]);
export const MAX_BOT_HANDOFF_LENGTH = 920;
const HandoffText = TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_BOT_HANDOFF_LENGTH));
export const BotHandoff = Schema.Struct({
  sourceRunId: RunId,
  leadId: Id,
  projectId: ProjectId,
  method: Schema.Literals(["automatic", "manual"]),
  branch: Schema.optionalKey(HandoffText),
  goal: HandoffText,
  request: Schema.optionalKey(HandoffText),
  shared: Schema.optionalKey(HandoffText),
  result: Schema.optionalKey(HandoffText),
  testReport: Schema.optionalKey(Schema.Struct({ runner: TestRunner, tests: PositiveInt })),
  next: Schema.Literals(["check", "review", "wait", "paused"]),
  files: Schema.Array(HandoffText).check(Schema.isMaxLength(8)),
  checkpoint: Schema.optionalKey(HandoffText),
  jobs: Schema.Array(
    Schema.Struct({
      id: NodeId,
      name: Schema.optionalKey(Label),
      title: HandoffText,
      state: Schema.Literals(["working", "finished", "stopped"]),
      revision: BotAssignment.fields.sourceRevision,
    }),
  ).check(Schema.isMaxLength(8)),
});
export type BotHandoff = typeof BotHandoff.Type;

export const BotSessionRequest = Schema.Struct({
  threadId: ThreadId,
  sourceRunId: RunId,
  leadId: Id,
  projectId: ProjectId,
  branch: Schema.NullOr(Schema.String),
  // A missing brief only previews what the host would carry.
  text: Schema.optionalKey(HandoffText),
});
export type BotSessionRequest = typeof BotSessionRequest.Type;
export const BotSessionResult = Schema.Struct({
  brief: BotHandoff,
  recorded: Schema.Boolean,
});
export type BotSessionResult = typeof BotSessionResult.Type;

export const AssignmentChat = Schema.Struct({
  threadId: ThreadId,
  taskId: NodeId,
  childThreadId: ThreadId,
  runId: RunId,
  assignment: BotAssignment,
});
export type AssignmentChat = typeof AssignmentChat.Type;

export const assignmentChatKey = (target: AssignmentChat) =>
  JSON.stringify([
    target.threadId,
    target.taskId,
    target.childThreadId,
    target.runId,
    target.assignment.lead.id,
    target.assignment.lead.revision,
    target.assignment.member?.id,
    target.assignment.member?.revision,
    target.assignment.projectId,
    target.assignment.sourceRevision,
  ]);

export const ResumeAssignment = Schema.Struct({
  target: AssignmentChat,
  pausedRunId: RunId,
});
export type ResumeAssignment = typeof ResumeAssignment.Type;

export const SideTurn = Schema.Struct({ runId: RunId, providerTurnId: ProviderTurnId });
export type SideTurn = typeof SideTurn.Type;

export const AssignmentCheck = Schema.Struct({
  runId: RunId,
  checkpointId: CheckpointId,
  revision: BotAssignment.fields.sourceRevision,
});
export type AssignmentCheck = typeof AssignmentCheck.Type;

export const SideInput = Schema.Struct({
  id: Id,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(1600)),
  action: Schema.Literals(["ask", "guide", "review"]),
  turn: Schema.optionalKey(SideTurn),
});
export type SideInput = typeof SideInput.Type;
export const FollowUpCheck = Schema.Struct({
  target: AssignmentChat,
  id: Id,
  text: SideInput.fields.text,
  check: AssignmentCheck,
});
export type FollowUpCheck = typeof FollowUpCheck.Type;

export const SideReply = Schema.Union([
  Schema.Struct({
    type: Schema.Literals(["answer", "progress"]),
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(4000)),
  }),
  Schema.Struct({
    type: Schema.Literals(["sent", "review", "unavailable", "interrupted", "failed"]),
    reason: Schema.optionalKey(Schema.Literal("checkout")),
    taskId: Schema.optionalKey(NodeId),
  }),
]);
export type SideReply = typeof SideReply.Type;
export const ShareSideMessage = Schema.Struct({
  target: AssignmentChat,
  id: Id,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2200)),
});
export type ShareSideMessage = typeof ShareSideMessage.Type;

export const SideExchange = Schema.Struct({
  shared: Schema.optionalKey(Schema.Literal(true)),
  ...SideInput.fields,
  check: Schema.optionalKey(AssignmentCheck),
  sentAt: IsoDateTime,
  reply: Schema.NullOr(SideReply),
});
export type SideExchange = typeof SideExchange.Type;

export function sideExcerpt({ reply, text }: SideExchange) {
  if (!reply) return null;
  if ("text" in reply) return reply.text;
  return reply.type === "review" || reply.type === "unavailable" ? text : null;
}

export const SideAccess = Schema.Struct({
  mode: Schema.Literals(["answer", "progress", "archived"]),
  turn: Schema.NullOr(SideTurn),
  check: Schema.optionalKey(AssignmentCheck),
});
export type SideAccess = typeof SideAccess.Type;
export const SideSnapshot = Schema.Struct({
  access: SideAccess,
  messages: Schema.Array(SideExchange),
});
export type SideSnapshot = typeof SideSnapshot.Type;

export const BOT_OTTERS = ["Sunny", "Scout", "Pip", "Clover", "Bolt", "Echo"] as const;
export const BOT_FACES = [
  "Sunny",
  "Bolt",
  "Scout",
  "Clover",
  "Pip",
  "Echo",
  "Comet",
  "Bean",
  "Dot",
  "Nova",
  "Bloom",
  "Chip",
] as const;
export const BOT_COLORS = [
  "#99a9bf",
  "#ff8a21",
  "#9757ff",
  "#13b777",
  "#4584ff",
  "#12b9da",
  "#f55d69",
  "#f5b72c",
  "#ed67b2",
  "#726ef1",
] as const;
const BotCharacter = Schema.Struct({
  face: Schema.Literals(BOT_FACES),
  color: Schema.Literals(BOT_COLORS),
});
export type BotCharacter = typeof BotCharacter.Type;

export const BotAvatar = Schema.Union([
  Schema.Literals(BOT_OTTERS),
  Schema.String.check(
    Schema.isMaxLength(32_768),
    Schema.isPattern(/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/),
  ),
]);
export type BotAvatar = typeof BotAvatar.Type;

export const BotTool = Schema.Struct({
  name: ToolName,
  description: Schema.String.check(Schema.isMaxLength(512)),
  inputSchema: Schema.Record(Schema.String, Schema.Json),
});
export type BotTool = typeof BotTool.Type;

const SecretSlot = Schema.Struct({
  name: TrimmedNonEmptyString.check(
    Schema.isMaxLength(128),
    Schema.isPattern(/^[A-Za-z_][A-Za-z0-9_-]*$/),
  ),
  secret: SecretReference,
  bearer: Schema.Boolean,
});
export const BotConnection = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("stdio"),
    command: TrimmedNonEmptyString.check(
      Schema.isMaxLength(1024),
      Schema.isPattern(/^[^\0\r\n]+$/),
    ),
    args: Schema.Array(
      Schema.String.check(Schema.isMaxLength(2048), Schema.isPattern(/^[^\0\r\n]*$/)),
    ).check(Schema.isMaxLength(64)),
    secrets: Schema.Array(SecretSlot).check(Schema.isMaxLength(32)),
  }),
  Schema.Struct({
    type: Schema.Literal("http"),
    url: TrimmedNonEmptyString.check(Schema.isMaxLength(2048)),
    secrets: Schema.Array(SecretSlot).check(Schema.isMaxLength(32)),
  }),
]);
export type BotConnection = typeof BotConnection.Type;
export const BotConnectorTest = Schema.Struct({
  connection: BotConnection,
  allowCommand: Schema.Boolean,
});
export type BotConnectorTest = typeof BotConnectorTest.Type;
export const BotConnectorApp = Schema.Literals(["slack", "github", "figma", "jira"]);
export type BotConnectorApp = typeof BotConnectorApp.Type;
// This groups a user-configured server in the picker. Only a revision-bound tool grant authorizes use.
const connectorApp = Schema.optionalKey(Schema.NullOr(BotConnectorApp));
export const BotConnectorSummary = Schema.Struct({
  app: connectorApp,
  ...Revision,
  name: Label,
  type: Schema.Literals(["http", "stdio"]),
});
export type BotConnectorSummary = typeof BotConnectorSummary.Type;
export const BotConnector = Schema.Struct({
  ...BotConnectorSummary.fields,
  connection: BotConnection,
  tools: Schema.Array(BotTool).check(Schema.isMaxLength(256)),
});
export type BotConnector = typeof BotConnector.Type;

export function supportsBotConnectors(driver: string | undefined): boolean {
  return driver === "codex" || driver === "claudeAgent";
}

export const BotGrant = Schema.Struct({
  ...Revision,
  tools: Schema.Array(ToolName).check(Schema.isMinLength(1), Schema.isMaxLength(128)),
});
export type BotGrant = typeof BotGrant.Type;
export const BotKind = Schema.Literals(["bot", "coding"]);
export type BotKind = typeof BotKind.Type;
const botBehavior = {
  // Older clients still display and edit the original avatar.
  character: Schema.optionalKey(BotCharacter),
  kind: Schema.optionalKey(BotKind),
  autoDelegate: Schema.optionalKey(Schema.Boolean),
};
export const BotSettings = Schema.Struct({
  ...botBehavior,
  name: Label,
  avatar: BotAvatar,
  modelSelection: Schema.NullOr(ModelSelection),
  enabled: Schema.Boolean,
  memoryMode: Schema.Literals(["manual", "ask"]),
  grants: Schema.Array(BotGrant).check(Schema.isMaxLength(16)),
});
export type BotSettings = typeof BotSettings.Type;
export const BotProfile = Schema.Struct({
  ...BotSettings.fields,
  soul: TrimmedNonEmptyString.check(Schema.isMaxLength(16_000)),
});
export type BotProfile = typeof BotProfile.Type;

export const MAX_BOT_RULES_PER_SCOPE = 4;
export const MAX_BOT_RULE_LENGTH = 600;
export const MAX_BOT_NOTE_ALIASES = 6;
const noteOptions = {
  use: Schema.optionalKey(Schema.Literals(["always", "relevant"])),
  aliases: Schema.optionalKey(Schema.Array(Label).check(Schema.isMaxLength(MAX_BOT_NOTE_ALIASES))),
  expiresAt: Schema.optionalKey(Schema.NullOr(IsoDateTime)),
};
const PassingRun = Schema.Struct({
  threadId: ThreadId,
  runId: RunId,
  passedAt: IsoDateTime,
  tests: PositiveInt,
});
export const BotProcedure = Schema.Struct({
  runner: TestRunner,
  evidence: Schema.Tuple([PassingRun, PassingRun, PassingRun]),
});
export type BotProcedure = typeof BotProcedure.Type;

export const BotNoteMetadata = Schema.Struct({
  procedure: Schema.optionalKey(BotProcedure),
  ...noteOptions,
  id: Id,
  version: Id,
  projectId: Schema.NullOr(ProjectId),
  sourceThreadId: Schema.NullOr(ThreadId),
  sourceMessageId: Schema.optionalKey(MessageId),
  status: Schema.Literals(["active", "suggested", "archived"]),
  updatedAt: IsoDateTime,
});
export type BotNoteMetadata = typeof BotNoteMetadata.Type;
export const BotNote = Schema.Struct({ ...BotNoteMetadata.fields, text: NoteText });
export type BotNote = typeof BotNote.Type;
export const BotDocument = Schema.Struct({
  localSearch: Schema.optionalKey(Schema.Boolean),
  membership: Schema.optionalKey(BotMembership),
  workRevision: Schema.optionalKey(PositiveInt),
  ...Revision,
  ...BotProfile.fields,
  notes: Schema.Array(BotNote),
});
export type BotDocument = typeof BotDocument.Type;
export const BotStarter = Schema.Literals(["loopy", "bolt"]);
export type BotStarter = typeof BotStarter.Type;
const BotCheckoutStatus = Schema.Union([
  Schema.Literals([
    "approval",
    "working",
    "failed",
    "stale",
    "unavailable",
    "stopped",
    "interrupted",
    "reproduced",
    "expired",
  ]),
  Schema.Struct({ passed: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })) }),
]);
export type BotCheckoutStatus = typeof BotCheckoutStatus.Type;

export const DailyCheckStatus = Schema.Struct({
  status: Schema.Literals([
    "dailyReview",
    "dailyActive",
    "dailyPaused",
    "dailyReady",
    "dailyAttention",
  ]),
  updatedAt: IsoDateTime,
});
export type DailyCheckStatus = typeof DailyCheckStatus.Type;

export const TeamWorkPhase = Schema.Literals([
  "running",
  "reviewing",
  "completed",
  "partial",
  "failed",
  "stopped",
  "interrupted",
]);

export const BotSummary = Schema.Struct({
  teamProgress: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        threadId: Schema.NullOr(ThreadId),
        phase: TeamWorkPhase,
        reviewDraft: Schema.optionalKey(Schema.Literal(true)),
        research: Schema.optionalKey(Schema.Literal(true)),
        count: PositiveInt,
        createdAt: IsoDateTime,
      }),
    ),
  ),
  ...botBehavior,
  workRevision: Schema.optionalKey(PositiveInt),
  dailyCheck: Schema.optionalKey(DailyCheckStatus),
  weekday: Schema.optionalKey(
    Schema.Struct({
      status: Schema.Literals(["briefReady", "briefReading", "briefReview", "briefBlocked"]),
      updatedAt: IsoDateTime,
    }),
  ),
  repair: Schema.optionalKey(
    Schema.Struct({
      status: Schema.Literals([
        "approval",
        "working",
        "waiting",
        "expired",
        "interrupted",
        "stopped",
        "repairFailed",
        "repairDone",
        "filePassed",
        "fileFailed",
      ]),
      updatedAt: IsoDateTime,
    }),
  ),
  checkout: Schema.optionalKey(
    Schema.Struct({
      status: BotCheckoutStatus,
      updatedAt: IsoDateTime,
      /** The worker run this status is about. A later run in that thread is not covered by it. */
      run: Schema.optionalKey(Schema.Struct({ threadId: ThreadId, runId: RunId })),
    }),
  ),
  starter: Schema.optionalKey(BotStarter),
  ...Revision,
  name: Label,
  avatar: BotAvatar,
  enabled: Schema.Boolean,
  modelSelection: Schema.NullOr(ModelSelection),
  pending: Schema.Int,
  toolCount: Schema.Int,
  needsReview: Schema.Boolean,
  homeThreadId: Schema.NullOr(ThreadId),
});
export type BotSummary = typeof BotSummary.Type;
// Memory, presentation and future delegation preferences can change without invalidating work.
export function acceptsWorkRevision(
  current: { revision: number; workRevision?: number },
  revision: number,
) {
  return revision >= (current.workRevision ?? current.revision) && revision <= current.revision;
}

/** Older custom bots supported both Home and projects. Keep their existing entry points. */
export function isCodingAgent(bot: Pick<BotSummary, "kind" | "starter">) {
  return bot.kind === "coding" || (bot.kind === undefined && bot.starter === "bolt");
}

export const Teammate = Schema.Struct({ ...BotSummary.fields, membership: BotMembership });
export type Teammate = typeof Teammate.Type;
export const BotDirectory = Schema.Struct({
  teammates: Schema.optionalKey(Schema.Array(Teammate)),
  bots: Schema.Array(BotSummary),
  connectors: Schema.Array(BotConnectorSummary),
});
export type BotDirectory = typeof BotDirectory.Type;

export const BotGet = Schema.Struct({ id: Id });
export const BotMemoryChange = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("remember"),
    ...noteOptions,
    version: Schema.optionalKey(Id),
    replaceVersion: Schema.optionalKey(Id),
    text: NoteText,
    projectId: Schema.NullOr(ProjectId),
    sourceThreadId: Schema.NullOr(ThreadId),
  }),
  Schema.Struct({
    action: Schema.Literals(["forget", "restore", "dismiss", "delete"]),
    version: Id,
  }),
]);
export type BotMemoryChange = typeof BotMemoryChange.Type;
export const BotWrite = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("create"),
    profile: BotProfile,
    starter: Schema.optionalKey(BotStarter),
  }),
  Schema.Struct({
    type: Schema.Literal("addTeammate"),
    lead: Schema.Struct(Revision),
    role: Label,
    profile: BotProfile,
  }),
  Schema.Struct({
    type: Schema.Literal("update"),
    ...Revision,
    ...teamScope,
    role: Schema.optionalKey(Label),
    profile: BotProfile,
  }),
  Schema.Struct({
    type: Schema.Literal("appTools"),
    ...Revision,
    connector: Schema.Struct(Revision),
    tools: Schema.Array(ToolName).check(Schema.isMaxLength(128)),
  }),
  Schema.Struct({
    type: Schema.Literal("delegation"),
    ...Revision,
    automatic: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("enable"),
    ...Revision,
    ...teamScope,
    enabled: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("memorySearch"),
    ...Revision,
    ...teamScope,
    enabled: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("memory"),
    ...Revision,
    ...teamScope,
    change: BotMemoryChange,
    activityThreadId: Schema.optionalKey(ThreadId),
  }),
  Schema.Struct({
    type: Schema.Literal("connect"),
    app: connectorApp,
    previous: Schema.NullOr(Schema.Struct(Revision)),
    name: Label,
    ...BotConnectorTest.fields,
  }),
  Schema.Struct({ type: Schema.Literal("disconnect"), ...Revision }),
]);
export type BotWrite = typeof BotWrite.Type;
export const BotWriteResult = Schema.Struct({
  ...Revision,
  noteVersion: Schema.optionalKey(Id),
});
export type BotWriteResult = typeof BotWriteResult.Type;
export const BotTurnQuery = Schema.Struct({
  threadId: ThreadId,
  historyFor: Schema.optionalKey(Id),
});
export const BotMemoryActivity = Schema.Struct({
  runId: RunId,
  action: Schema.Literals(["remember", "forget", "restore"]),
  createdAt: IsoDateTime,
});
export type BotMemoryActivity = typeof BotMemoryActivity.Type;
const RecallReason = Schema.Literals(["rule", "check", "keyword", "alias", "semantic"]);
export type BotRecallReason = typeof RecallReason.Type;
export const BotTurnInfo = Schema.Struct({
  projectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
  memoryChanges: Schema.optionalKey(Schema.Array(BotMemoryActivity).check(Schema.isMaxLength(64))),
  search: Schema.optionalKey(Schema.Literals(["text", "local", "offline"])),
  matches: Schema.optionalKey(Schema.Array(Schema.Struct({ version: Id, reason: RecallReason }))),
  runId: RunId,
  ...Revision,
  versions: Schema.Array(Id),
});
export type BotTurnInfo = typeof BotTurnInfo.Type;

export class BotError extends Schema.TaggedError<BotError>()("BotError", {
  code: Schema.Literals([
    "missing",
    "conflict",
    "disabled",
    "invalid",
    "denied",
    "unsupported",
    "sign_in",
    "offline",
    "storage",
  ]),
  message: Schema.String,
}) {}
