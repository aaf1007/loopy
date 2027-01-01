import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, PositiveInt } from "./baseSchemas.ts";
import { BotGet } from "./bots.ts";

const label = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));
const key = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9._-]{1,100}$/));
const scope = { ...BotGet.fields, revision: PositiveInt };
const message = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4000));
export const BriefSourceRef = Schema.Struct({ key, revision: PositiveInt });
export type BriefSourceRef = typeof BriefSourceRef.Type;
export const GmailPermissions = Schema.Struct({ saveDraft: Schema.Boolean, send: Schema.Boolean });
export type GmailPermissions = typeof GmailPermissions.Type;
// One mailbox, with no display name, group shorthand or header delimiters.
const mailbox = label.check(
  Schema.isPattern(
    /^[a-zA-Z0-9_%+-]+(?:\.[a-zA-Z0-9_%+-]+)*@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/,
  ),
);
export const GmailEnvelope = Schema.Struct({
  from: mailbox,
  to: mailbox,
  subject: label.check(Schema.isTrimmed(), Schema.isPattern(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)),
  operation: Schema.Literals(["saveDraft", "send"]),
});
export const GmailReview = Schema.Struct({ ...GmailEnvelope.fields, key, version: label });
export type GmailReview = typeof GmailReview.Type;
export const GmailDelivery = Schema.Struct({
  envelope: GmailReview,
  state: Schema.Literals(["review", "unknown", "confirmed"]),
});
export type GmailDelivery = typeof GmailDelivery.Type;
export const GmailMessage = Schema.Struct({
  ...GmailEnvelope.fields,
  text: message.check(
    Schema.isTrimmed(),
    Schema.isPattern(/^(?:[^\p{Cc}\u202a-\u202e\u2066-\u2069]|\n|\t)+$/u),
  ),
});
export type GmailMessage = typeof GmailMessage.Type;
export const BriefSource = Schema.Struct({
  ...BriefSourceRef.fields,
  kind: Schema.Literals(["mail", "calendar"]),
  account: label,
  label,
  sample: Schema.Boolean,
  /** A connected host account starts with no access for bots, including on upgrade. */
  botIds: Schema.optionalKey(Schema.Array(BotGet.fields.id)),
  /** A fresh ID on regrant keeps a revoked routine from silently coming back. */
  readGrants: Schema.optionalKey(
    Schema.Array(Schema.Struct({ ...BotGet.fields, version: BotGet.fields.id })),
  ),
  mail: Schema.optionalKey(
    Schema.Array(Schema.Struct({ ...BotGet.fields, ...GmailPermissions.fields })),
  ),
});
export type BriefSource = typeof BriefSource.Type;

/** A host observation about a saved account. It can narrow a grant, never authorize a call. */
export const BriefGoogleCheck = Schema.Struct({
  key,
  denied: Schema.Boolean,
  mail: Schema.optionalKey(GmailPermissions),
});
export type BriefGoogleCheck = typeof BriefGoogleCheck.Type;

export const BriefAccess = Schema.Struct({
  sources: Schema.Array(BriefSource),
  version: label,
  unavailable: Schema.Boolean,
  /** Separate from `version`, which a morning review compares with its own sources. */
  google: Schema.optionalKey(
    Schema.Struct({
      version: label,
      unavailable: Schema.Boolean,
      checks: Schema.optionalKey(Schema.Array(BriefGoogleCheck).check(Schema.isMaxLength(2))),
    }),
  ),
});
export type BriefAccess = typeof BriefAccess.Type;
const BotAccess = Schema.Struct({ ...scope, version: label });
export const BriefGoogleInput = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("check"),
    kind: Schema.optionalKey(BriefSource.fields.kind),
  }),
  /** Keys come from a check, so a different account cannot be connected by mistake. */
  Schema.Struct({
    action: Schema.Literal("connect"),
    grant: Schema.optionalKey(
      Schema.Struct({ ...BotAccess.fields, mail: Schema.optionalKey(GmailPermissions) }),
    ),
    keys: Schema.Array(key).check(Schema.isMinLength(1), Schema.isMaxLength(2)),
  }),
  Schema.Struct({ action: Schema.Literal("revoke"), key, grant: BotAccess }),
  Schema.Struct({ action: Schema.Literal("disconnect"), key }),
]);
export type BriefGoogleInput = typeof BriefGoogleInput.Type;
export const BriefGoogleAccount = Schema.Struct({
  kind: BriefSource.fields.kind,
  found: Schema.NullOr(
    Schema.Struct({ key, account: label, mail: Schema.optionalKey(GmailPermissions) }),
  ),
  issue: Schema.NullOr(Schema.Literals(["offline", "limited", "denied"])),
});
export type BriefGoogleAccount = typeof BriefGoogleAccount.Type;
export const BriefAppsInput = Schema.Struct({
  ...scope,
  timeZone: label,
  sources: Schema.Array(
    Schema.Struct({
      ...BriefSourceRef.fields,
      /** A saved selection must match the original read grant. Null pins an older unversioned grant. */
      readGrant: Schema.optionalKey(Schema.NullOr(BotGet.fields.id)),
    }),
  ).check(Schema.isMaxLength(2)),
  /** One Google source for a chat preview, without advancing the next incremental brief. */
  previewGoogleVersion: Schema.optionalKey(label),
  selectedText: Schema.optionalKey(message),
  selectedTextId: Schema.optionalKey(Schema.String.check(Schema.isUUID())),
  editing: Schema.optionalKey(Schema.Array(key).check(Schema.isMaxLength(100))),
});
export type BriefAppsInput = typeof BriefAppsInput.Type;
export const BriefEntry = Schema.Struct({
  id: key,
  source: key,
  revision: PositiveInt,
  title: label,
  excerpt: Schema.String.check(Schema.isMaxLength(450)),
  at: IsoDateTime,
  end: Schema.optionalKey(IsoDateTime),
  due: Schema.optionalKey(IsoDateTime),
  meeting: Schema.optionalKey(
    Schema.Struct({ start: IsoDateTime, end: IsoDateTime, alternative: IsoDateTime }),
  ),
  cancelled: Schema.optionalKey(Schema.Boolean),
  allDay: Schema.optionalKey(Schema.Literal(true)),
  /** On the calendar without blocking time, so it never counts as a conflict. */
  free: Schema.optionalKey(Schema.Literal(true)),
});
export type BriefEntry = typeof BriefEntry.Type;
export const BriefCoverage = Schema.Struct({
  key,
  state: Schema.Literals(["checked", "truncated", "denied", "offline", "limited", "incomplete"]),
  lastSuccess: Schema.NullOr(IsoDateTime),
  since: IsoDateTime,
});
export type BriefCoverage = typeof BriefCoverage.Type;
export const BriefDraftRef = Schema.Struct({
  source: BriefSourceRef,
  entry: key,
  entryRevision: PositiveInt,
  version: NonNegativeInt,
});
const checkoutChecked = Schema.optionalKey(Schema.Literal(true));
const calendarContext = Schema.optionalKey(Schema.String.check(Schema.isMaxLength(512)));
export const BriefMail = Schema.Struct({ ...GmailDelivery.fields, botRevision: PositiveInt });
export type BriefMail = typeof BriefMail.Type;
export const BriefDraft = Schema.Struct({
  mail: Schema.optionalKey(BriefMail),
  calendarContext,
  checkoutChecked,
  ...BriefDraftRef.fields,
  text: message,
  review: Schema.Boolean,
  /** The source no longer returns the message this reply answers. */
  missing: Schema.optionalKey(Schema.Literal(true)),
  title: label,
});
export type BriefDraft = typeof BriefDraft.Type;
export const BriefDraftInput = Schema.Struct({
  ...scope,
  ...BriefDraftRef.fields,
  change: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("keep"),
      text: message,
      calendarContext,
      checkoutChecked,
    }),
    Schema.Struct({ type: Schema.Literal("discard") }),
    Schema.Struct({
      type: Schema.Literal("dismissMail"),
      state: Schema.Literals(["unknown", "confirmed"]),
    }),
    Schema.Struct({
      type: Schema.Literals(["reviewMail", "confirmMail"]),
      text: GmailMessage.fields.text,
      envelope: GmailReview,
    }),
  ]),
});
export type BriefDraftInput = typeof BriefDraftInput.Type;
export const BriefDecision = Schema.Struct({
  source: key,
  entry: key,
  kind: Schema.Literals(["reply", "overlap", "meeting", "request"]),
  related: Schema.Array(Schema.Struct({ source: key, entry: key })),
  suggested: Schema.optionalKey(IsoDateTime),
});
export type BriefDecision = typeof BriefDecision.Type;
export const BriefAppsResult = Schema.Struct({
  observedAt: IsoDateTime,
  version: label,
  /** Set when the brief read a Google source. */
  googleVersion: Schema.optionalKey(label),
  coverage: Schema.Array(BriefCoverage),
  entries: Schema.Array(BriefEntry),
  decisions: Schema.Array(BriefDecision),
  drafts: Schema.Array(BriefDraft),
  hostOffsetsMs: Schema.optionalKey(Schema.Record(IsoDateTime, Schema.Int)),
});
export type BriefAppsResult = typeof BriefAppsResult.Type;
