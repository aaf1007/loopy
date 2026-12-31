import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, PositiveInt, ProjectId } from "./baseSchemas.ts";
import { BotGet } from "./bots.ts";
import { CheckoutRun } from "./checkout.ts";
import { ProjectCheck, ProjectObservation } from "./projectChecks.ts";

const { id: Id, revision: Digest, baseSha } = CheckoutRun.fields;

/** Where a saved check came from. It identifies host records and never carries a task, command or matched text. */
export const LearnedCheckRef = Schema.Struct({
  /** One check in one project. A changed test or another project has a different key. */
  key: Digest,
  /** `file` matches text in one tracked file. Only `checkout` is a regression test. */
  kind: Schema.Literals(["checkout", "file"]),
  test: Digest,
  projectId: ProjectId,
  jobId: Id,
  baseSha,
  revision: Digest,
  passedAt: IsoDateTime,
  passedIn: Schema.optionalKey(Schema.Literals(["worktree", "project"])),
  viewport: Schema.optionalKey(CheckoutRun.fields.viewport),
});
export type LearnedCheckRef = typeof LearnedCheckRef.Type;

/** Plain words for the bot. This catches common shell symbols, links and addresses. The user reviews the rest. */
export const LearnedCheckText = Schema.String.check(
  Schema.isMaxLength(600),
  Schema.isPattern(/^\S(?:.*\S)?$/u),
  Schema.makeFilter(
    (text: string) =>
      !/[`|;<>{}\\]|&&|\$\(|:\/\/|[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/iu.test(text),
    { expected: "plain text without shell symbols, web links or email addresses" },
  ),
);

const View = {
  ...LearnedCheckRef.fields,
  /** Null once this host no longer offers the project. */
  projectTitle: Schema.NullOr(Schema.String),
  setup: Schema.optionalKey(
    Schema.Struct({ id: Digest, scripts: NonNegativeInt, tools: NonNegativeInt }),
  ),
  approvedSetupId: Schema.optionalKey(Digest),
  /** Read from the original request while the project is available. */
  check: Schema.NullOr(ProjectCheck),
};
export const LearnedCheck = Schema.Union([
  Schema.Struct({
    ...View,
    status: Schema.Literal("suggested"),
    priorPass: Schema.optionalKey(
      Schema.Struct({ jobId: Id, baseSha, revision: Digest, passedAt: IsoDateTime }),
    ),
  }),
  Schema.Struct({ ...View, status: Schema.Literal("declined"), version: Id }),
  Schema.Struct({
    ...View,
    status: Schema.Literals(["active", "archived"]),
    version: Id,
    text: LearnedCheckText,
    /** The bot recalls a check only while its project, commands, tools and test match. */
    current: Schema.Boolean,
  }),
]);
export type LearnedCheck = typeof LearnedCheck.Type;

export const LearnedChecks = Schema.Struct({
  revision: NonNegativeInt,
  /** `manual` follows the bot's own memory setting. */
  suggestions: Schema.Literals(["on", "paused", "manual"]),
  checks: Schema.Array(LearnedCheck),
});
export type LearnedChecks = typeof LearnedChecks.Type;

const Target = { ...BotGet.fields, revision: NonNegativeInt };
const Suggestion = { key: Digest, jobId: Id, tested: Digest };
export const LearnedCheckAction = Schema.Union([
  Schema.Struct({
    ...Target,
    action: Schema.Literal("accept"),
    ...Suggestion,
    setupId: Digest,
    text: LearnedCheckText,
  }),
  Schema.Struct({ ...Target, action: Schema.Literal("decline"), ...Suggestion }),
  Schema.Struct({
    ...Target,
    action: Schema.Literal("edit"),
    version: Id,
    text: LearnedCheckText,
  }),
  Schema.Struct({
    ...Target,
    action: Schema.Literals(["reconsider", "forget", "restore"]),
    version: Id,
  }),
  // "check" reads the project once. "renew" also approves the check under the current conditions.
  Schema.Struct({ ...Target, action: Schema.Literal("check"), version: Id }),
  Schema.Struct({ ...Target, action: Schema.Literal("renew"), version: Id, setupId: Digest }),
  Schema.Struct({
    ...Target,
    action: Schema.Literal("forgetProject"),
    projectId: ProjectId,
    botRevision: PositiveInt,
  }),
  Schema.Struct({ ...Target, action: Schema.Literals(["pause", "resume"]) }),
]);
export type LearnedCheckAction = typeof LearnedCheckAction.Type;
export const LearnedCheckReceipt = Schema.Struct({
  revision: NonNegativeInt,
  observation: Schema.optionalKey(ProjectObservation),
});
export type LearnedCheckReceipt = typeof LearnedCheckReceipt.Type;
