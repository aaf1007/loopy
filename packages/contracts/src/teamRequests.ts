import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  BotAssignmentMember,
  BotKind,
  TeamMemberRef,
  TeamWorkPhase,
  ShareSideMessage,
} from "./bots.ts";
import { GmailDelivery, GmailMessage, GmailReview } from "./briefApps.ts";
import { CheckoutRun } from "./checkout.ts";
import { ProjectCheck } from "./projectChecks.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const MAX_TEAM_BRIEFS = 3;
export const MAX_TEAM_BRIEF_LENGTH = 540;
const Id = TeamMemberRef.fields.id;
const Digest = CheckoutRun.fields.revision;
const File = ProjectCheck.fields.path;
const conversation = { threadId: Schema.NullOr(ThreadId) };
export const TeamLocation = Schema.Struct({
  leadId: Id,
  ...conversation,
  includeResearch: Schema.optionalKey(Schema.Literal(true)),
});
export type TeamLocation = typeof TeamLocation.Type;

export function teamLocationKey({ leadId, threadId }: TeamLocation) {
  return JSON.stringify([leadId, threadId]);
}

export const TeamBrief = Schema.Struct({
  member: TeamMemberRef,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_TEAM_BRIEF_LENGTH)),
  file: Schema.optionalKey(File),
});
export type TeamBrief = typeof TeamBrief.Type;

const model = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  destination: Digest,
});

export const MAX_RESEARCH_SOURCES = 3;
export const MAX_RESEARCH_TITLE = 80;
export const MAX_RESEARCH_EXCERPT = 3000;

const ResearchSources = Schema.Array(
  Schema.Struct({
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_RESEARCH_TITLE)),
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_RESEARCH_EXCERPT)),
  }),
).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_RESEARCH_SOURCES));
export type ResearchSources = typeof ResearchSources.Type;

export function numberedSources(sources: ResearchSources) {
  return sources.map(({ title, text }, i) => ({ label: `[${i + 1}]`, title, text }));
}

export function isHomeResearch(request: {
  lead: TeamMemberRef;
  threadId: ThreadId | null;
  projectId: ProjectId | null;
  briefs: readonly TeamBrief[];
}) {
  const [brief] = request.briefs;
  return (
    request.threadId === null &&
    request.projectId === null &&
    request.briefs.length === 1 &&
    brief?.member.id === request.lead.id &&
    brief.member.revision === request.lead.revision &&
    !brief.file
  );
}

export const TeamRequest = Schema.Struct({
  research: Schema.optionalKey(ResearchSources),
  id: Id,
  lead: TeamMemberRef,
  ...conversation,
  draft: Schema.Boolean,
  projectId: Schema.NullOr(ProjectId),
  model,
  briefs: Schema.Array(TeamBrief).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_TEAM_BRIEFS),
    Schema.makeFilter(
      (briefs) => new Set(briefs.map(({ member }) => member.id)).size === briefs.length,
      { expected: "one brief per teammate" },
    ),
  ),
}).check(
  Schema.makeFilter((request) => !request.research || isHomeResearch(request), {
    expected: "a single research question for the bot in Home",
  }),
);
export type TeamRequest = typeof TeamRequest.Type;

const TeamPlan = Schema.Struct({
  fingerprint: Digest,
  workspace: Digest,
  leadName: BotAssignmentMember.fields.name,
  host: TrimmedNonEmptyString,
  projectTitle: Schema.NullOr(TrimmedNonEmptyString),
  sourceRevision: Schema.NullOr(CheckoutRun.fields.baseSha),
  members: Schema.Array(
    Schema.Struct({ ...BotAssignmentMember.fields, kind: BotKind, file: Schema.NullOr(File) }),
  ),
});
export type TeamPlan = typeof TeamPlan.Type;

// A preview may contain project text. It never belongs in the durable job or the chat feed.
export const TeamPreview = Schema.Struct({
  plan: TeamPlan,
  files: Schema.Array(
    Schema.Struct({ memberId: Id, text: Schema.String.check(Schema.isMaxLength(12000)) }),
  ),
});
export type TeamPreview = typeof TeamPreview.Type;

const Reply = TrimmedNonEmptyString.check(Schema.isMaxLength(4000));
export const TeamStep = Schema.Struct({
  memberId: Id,
  phase: Schema.Literals(["queued", "running", "completed", "failed", "stopped"]),
  result: Schema.NullOr(Reply),
});
export type TeamStep = typeof TeamStep.Type;

const Excerpt = Schema.Struct({
  id: Id,
  memberId: Id,
  text: ShareSideMessage.fields.text,
  edited: Schema.Boolean,
  sharedAt: IsoDateTime,
});
export const MAX_TEAM_EXCERPTS = 8;
export const TeamMailAction = Schema.Struct({
  action: Schema.Literal("mail"),
  command: Schema.Literals(["review", "confirm"]),
  id: Id,
  fingerprint: Digest,
  revision: PositiveInt,
  envelope: GmailReview,
  text: GmailMessage.fields.text,
});
export type TeamMailAction = typeof TeamMailAction.Type;

export const TeamJob = Schema.Struct({
  createdAt: IsoDateTime,
  request: TeamRequest,
  plan: TeamPlan,
  phase: TeamWorkPhase,
  steps: Schema.Array(TeamStep),
  review: Schema.NullOr(Reply),
  replyDraft: Schema.optionalKey(
    Schema.Struct({
      revision: PositiveInt,
      text: Reply,
      discarded: Schema.Boolean,
      mail: Schema.optionalKey(GmailDelivery),
    }),
  ),
  excerpts: Schema.optionalKey(Schema.Array(Excerpt).check(Schema.isMaxLength(MAX_TEAM_EXCERPTS))),
});
export type TeamJob = typeof TeamJob.Type;
export const teamJobActive = ({ phase }: Pick<TeamJob, "phase">) =>
  phase === "running" || phase === "reviewing";

export const TeamItem = Schema.Union([
  TeamJob,
  Schema.Struct({
    id: Id,
    createdAt: IsoDateTime,
    phase: Schema.Literal("restricted"),
    active: Schema.Boolean,
  }),
]);
export type TeamItem = typeof TeamItem.Type;
export const MAX_TEAM_QUESTION_LENGTH = 1500;
export const TeamQuestionTarget = Schema.Struct({
  jobId: Id,
  memberId: Id,
  fingerprint: Digest,
});
export type TeamQuestionTarget = typeof TeamQuestionTarget.Type;
const message = {
  id: Id,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(MAX_TEAM_QUESTION_LENGTH)),
  includeResult: Schema.Boolean,
};
export const TeamQuestion = Schema.Struct({ ...message, target: TeamQuestionTarget });
export type TeamQuestion = typeof TeamQuestion.Type;
export const TeamExchange = Schema.Struct({
  ...message,
  sentAt: IsoDateTime,
  status: Schema.Literals(["asking", "answered", "failed", "interrupted"]),
  answer: Schema.NullOr(Reply),
});
export type TeamExchange = typeof TeamExchange.Type;

export const TeamAction = Schema.Union([
  TeamMailAction,
  Schema.Struct({
    action: Schema.Literal("reply"),
    id: Id,
    fingerprint: Digest,
    revision: NonNegativeInt,
    change: Schema.Union([
      Schema.Struct({ type: Schema.Literal("save"), text: Reply }),
      Schema.Struct({ type: Schema.Literals(["discard", "restore"]) }),
    ]),
  }),
  Schema.Struct({
    action: Schema.Literal("share"),
    target: TeamQuestionTarget,
    id: Id,
    text: ShareSideMessage.fields.text,
  }),
  Schema.Struct({ action: Schema.Literal("start"), request: TeamRequest, fingerprint: Digest }),
  Schema.Struct({ action: Schema.Literal("stop"), id: Id, memberId: Schema.optionalKey(Id) }),
]);
export type TeamAction = typeof TeamAction.Type;
