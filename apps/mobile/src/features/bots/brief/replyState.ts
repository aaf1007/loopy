import {
  canDeliver,
  dismissMailReceipt,
  type GmailAccount,
  replyTimeContext,
} from "@t3tools/client-runtime/bot-jobs";
import {
  acceptsWorkRevision,
  type BotSummary,
  type BriefAppsResult,
  type BriefDraftInput,
  type BriefSource,
  type FixResult,
} from "@t3tools/contracts";
import type { AppItem, ReplyEdit } from "./briefSources";

export type ReplyContext = {
  bot: Pick<BotSummary, "id" | "revision" | "workRevision">;
  apps: BriefAppsResult;
  sources: readonly BriefSource[];
  zone: string;
  fixes: readonly FixResult[];
  mail?: GmailAccount | null;
  canDismissMail?: boolean;
};

export const appTimes = ({ apps, zone }: Pick<ReplyContext, "apps" | "zone">) => ({
  timeZone: zone,
  hostOffsetsMs: apps.hostOffsetsMs,
});

function checkout(item: AppItem, { fixes, bot }: ReplyContext) {
  const result = fixes.find(
    ({ job: { origin, assignment } }) =>
      origin.kind === "home" &&
      origin.id === bot.id &&
      acceptsWorkRevision(bot, origin.revision) &&
      assignment?.source.key === item.source.key &&
      assignment.source.revision === item.source.revision &&
      assignment.entry === item.id,
  );
  if (!result) return null;
  const { job, proof } = result;
  const verified =
    proof &&
    (job.phase === "verified" || job.phase === "kept") &&
    job.threadId &&
    job.runId &&
    job.assignment?.entryRevision === item.entry?.revision &&
    proof.baseline.id === job.baselineId &&
    proof.baseline.jobId === job.jobId &&
    proof.after.id === job.afterId &&
    proof.after.jobId === job.jobId &&
    proof.after.baselineId === job.baselineId &&
    proof.baseline.baseSha === job.baseSha &&
    proof.after.baseSha === job.baseSha &&
    proof.baseline.worktreeId === proof.after.worktreeId &&
    proof.after.revision === job.lastCheck?.revision &&
    proof.after.passed === 3 &&
    proof.after.failed === 0;
  return {
    verified: !!verified,
    key: JSON.stringify([
      job.jobId,
      job.threadId,
      job.runId,
      job.revision,
      job.phase,
      verified ? job.afterId : null,
    ]),
  };
}

export function replyState(item: AppItem, context: ReplyContext) {
  const { sources, apps } = context;
  const { entry, saved, edit } = item;
  const calendar = sources.find(
    (source) =>
      source.kind === "calendar" &&
      apps.coverage.some((record) => record.key === source.key && record.state === "checked"),
  );
  const ends = item.related.flatMap(({ entry }) => (entry.end ? [entry.end] : []));
  const latest = ends.sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const suggested = calendar && latest ? item.decision?.suggested : undefined;
  // The wire value also has to round-trip a draft created on desktop.
  const calendarContext = entry?.meeting
    ? replyTimeContext(appTimes(context), calendar, suggested, latest)
    : undefined;
  const proof = checkout(item, context);
  const version = saved?.version ?? 0;
  const missing = !entry || !!saved?.missing;
  const entryRevision = entry?.revision ?? saved?.entryRevision ?? edit?.entryRevision ?? 0;
  const conflict = !!edit && edit.version !== version;
  const changed = saved?.review || (edit && edit.entryRevision !== entryRevision);
  const scheduleChanged =
    !!(edit || saved) && (edit ? edit.calendarContext : saved?.calendarContext) !== calendarContext;
  // A saved draft records only a boolean, so it cannot prove which checkout was reviewed.
  const recheck =
    !!saved?.checkoutChecked ||
    (!!proof && !proof.verified) ||
    (!!edit && edit.evidence !== (proof?.key ?? null));
  const reviewKey = JSON.stringify([
    version,
    saved?.mail?.state,
    entryRevision,
    missing,
    calendarContext,
    proof?.key,
  ]);
  const needsReview = !!(changed || scheduleChanged || missing || recheck);

  const ref = {
    id: context.bot.id,
    revision: context.bot.revision,
    entry: item.id,
    entryRevision,
    version,
    source: { key: item.source.key, revision: item.source.revision },
  };
  const mail = saved?.mail;
  const confirm: BriefDraftInput | null =
    saved &&
    mail?.state === "review" &&
    !edit &&
    !needsReview &&
    mail.botRevision === context.bot.revision &&
    !item.source.sample &&
    saved.entryRevision === entryRevision &&
    item.source.key === mail.envelope.key &&
    mail.envelope.version === apps.googleVersion &&
    canDeliver(context.mail ?? null, mail.envelope)
      ? { ...ref, change: { type: "confirmMail", envelope: mail.envelope, text: saved.text } }
      : null;

  function localEdit(text: string): ReplyEdit {
    return edit
      ? { ...edit, text }
      : {
          source: item.source,
          entry: item.id,
          entryRevision,
          version,
          text,
          evidence: proof?.key ?? null,
          calendarContext: saved ? saved.calendarContext : calendarContext,
        };
  }

  function change(
    type: "keep" | "discard",
    text: string,
    reviewed: string | null,
  ): BriefDraftInput | null {
    if (saved?.mail && saved.mail.state !== "review") return null;
    if (conflict || (type === "discard" && !saved)) return null;
    if (type === "keep" && (missing || !text.trim() || (needsReview && reviewed !== reviewKey)))
      return null;
    return {
      ...ref,
      change:
        type === "discard"
          ? { type }
          : {
              type,
              text,
              ...(calendarContext ? { calendarContext } : {}),
              ...(proof?.verified ? { checkoutChecked: true as const } : {}),
            },
    };
  }
  return {
    confirm,
    dismiss:
      saved && !edit && context.canDismissMail ? dismissMailReceipt(context.bot, saved) : null,
    missing,
    conflict,
    version,
    suggested,
    scheduleChanged,
    recheck,
    changed,
    needsReview,
    reviewKey,
    localEdit,
    change,
  };
}
