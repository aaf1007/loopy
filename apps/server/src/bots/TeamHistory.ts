import {
  BotError,
  MAX_TEAM_EXCERPTS,
  GmailReview,
  type TeamMailAction,
  TeamJob,
  TeamRequest,
  teamLocationKey,
  teamJobActive,
  type TeamLocation,
  type TeamAction,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { conflict } from "./checkout/FixStore.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(TeamJob));
const decode = Schema.decodeEffect(Schema.fromJsonString(TeamJob));
const same = Schema.toEquivalence(TeamRequest);
const sameEnvelope = Schema.toEquivalence(GmailReview);
const canReply = (job: TeamJob, fingerprint: string) =>
  job.plan.fingerprint === fingerprint &&
  !job.request.research &&
  job.request.threadId === null &&
  (job.phase === "completed" || job.phase === "partial");
const isBotError = Schema.is(BotError);
const storage = (error: unknown) =>
  isBotError(error)
    ? error
    : new BotError({ code: "storage", message: "Could not read team history." });
const keyOf = ({ lead, threadId }: TeamRequest) => teamLocationKey({ leadId: lead.id, threadId });

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const updates = yield* Reactivity.make;
  const directoryKey = "team-progress";
  const locks = yield* KeyedLock.make<string>();
  const rowFor = Effect.fn("TeamHistory.rowFor")(function* (id: string) {
    const [row] = yield* sql<{ payload: string }>`SELECT payload FROM team_requests WHERE id=${id}`;
    if (!row) return yield* conflict();
    return { job: yield* decode(row.payload), payload: row.payload };
  }, Effect.mapError(storage));
  const get = (id: string) => Effect.map(rowFor(id), ({ job }) => job);
  const recent = Effect.fn("TeamHistory.recent")(function* (location: TeamLocation) {
    const rows = yield* sql<{ payload: string }>`SELECT payload FROM team_requests
      WHERE location=${teamLocationKey(location)} ORDER BY sequence DESC LIMIT 6`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(storage));

  const reserve = Effect.fn("TeamHistory.reserve")(function* (job: TeamJob) {
    const { request } = job;
    const location = keyOf(request);
    const inserted = yield* sql`INSERT INTO team_requests(id,location,thread_id,active,payload)
      SELECT ${request.id},${location},${request.threadId},1,${yield* encode(job)}
      WHERE NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_threads
        WHERE thread_id=${request.threadId} AND deleted_at IS NOT NULL)
      ON CONFLICT DO NOTHING RETURNING id`;
    if (!inserted.length) {
      const existing = yield* get(request.id);
      if (!same(existing.request, request) || existing.plan.fingerprint !== job.plan.fingerprint)
        return yield* conflict();
      return false;
    }
    yield* sql.afterCommit(updates.invalidate([location, directoryKey]));
    return true;
  }, Effect.mapError(storage));

  const revise = (id: string, reduce: (current: TeamJob) => TeamJob | null) =>
    locks.withLock(
      id,
      Effect.gen(function* () {
        const { job: current, payload } = yield* rowFor(id);
        const next = reduce(current);
        if (!next) return yield* conflict();
        if (next === current) return current;
        const changed =
          yield* sql`UPDATE team_requests SET active=${Number(teamJobActive(next))},payload=${yield* encode(next)}
      WHERE id=${id} AND active=${Number(teamJobActive(current))} AND payload=${payload} RETURNING id`;
        if (!changed.length) return yield* conflict();
        yield* sql.afterCommit(updates.invalidate([keyOf(current.request), directoryKey]));
        return next;
      }).pipe(Effect.mapError(storage)),
    );
  const update = (id: string, reduce: (current: TeamJob) => TeamJob) =>
    revise(id, (current) => (teamJobActive(current) ? reduce(current) : current));
  const share = (job: TeamJob, excerpt: NonNullable<TeamJob["excerpts"]>[number]) =>
    revise(job.request.id, (current) => {
      if (current.plan.fingerprint !== job.plan.fingerprint) return null;
      const items = current.excerpts ?? [];
      const other = items.find((row) => row.id === excerpt.id && row.memberId === excerpt.memberId);
      if (other) return other.text === excerpt.text ? current : null;
      if (items.length >= MAX_TEAM_EXCERPTS) return null;
      return { ...current, excerpts: [...items, excerpt] };
    });
  const reply = ({ id, revision, change, fingerprint }: Extract<TeamAction, { action: "reply" }>) =>
    revise(id, (current) => {
      if (!canReply(current, fingerprint)) return null;
      const draft = current.replyDraft;
      if (draft?.mail && draft.mail.state !== "review") return null;
      if ((draft?.revision ?? 0) !== revision) return null;
      if (change.type === "save") {
        if (draft?.discarded) return null;
        return {
          ...current,
          replyDraft: { revision: revision + 1, text: change.text, discarded: false },
        };
      }
      const discarded = change.type === "discard";
      if (!draft || draft.discarded === discarded) return null;
      return { ...current, replyDraft: { text: draft.text, revision: revision + 1, discarded } };
    });
  const reviseMail = (
    { id, revision, fingerprint, envelope, text, command }: TeamMailAction,
    state: "review" | "unknown" | "confirmed",
  ) =>
    revise(id, (current) => {
      const draft = current.replyDraft;
      const expected = state === "confirmed" ? revision + 1 : revision;
      if (
        !canReply(current, fingerprint) ||
        !draft ||
        draft.discarded ||
        draft.revision !== expected
      )
        return null;
      if (command === "review") {
        if (state !== "review" || (draft.mail && draft.mail.state !== "review")) return null;
      } else if (
        draft.mail?.state !== (state === "confirmed" ? "unknown" : "review") ||
        draft.text !== text ||
        !sameEnvelope(draft.mail.envelope, envelope)
      )
        return null;
      return {
        ...current,
        replyDraft: {
          revision: draft.revision + 1,
          text,
          discarded: false,
          mail: {
            envelope,
            state,
          },
        },
      };
    });
  const overview = Effect.gen(function* () {
    const rows = yield* sql<{
      payload: string;
    }>`SELECT payload FROM team_requests WHERE active=1 OR sequence IN
      (SELECT MAX(sequence) FROM team_requests WHERE thread_id IS NULL GROUP BY location)
      ORDER BY sequence DESC`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }).pipe(Effect.mapError(storage));
  const recover = Effect.gen(function* () {
    const rows = yield* sql<{ id: string }>`SELECT id FROM team_requests WHERE active=1`;
    for (const { id } of rows) {
      yield* update(id, (job) => ({
        ...job,
        phase: "interrupted",
        steps: job.steps.map((step) =>
          step.phase === "running" || step.phase === "queued"
            ? { ...step, phase: "stopped" }
            : step,
        ),
      }));
    }
  }).pipe(Effect.mapError(storage));
  return {
    get,
    reserve,
    update,
    share,
    reply,
    mail: (input: TeamMailAction) =>
      reviseMail(input, input.command === "review" ? "review" : "unknown"),
    delivered: (input: TeamMailAction) => reviseMail(input, "confirmed"),
    recent,
    recover,
    overview: updates.stream([directoryKey], overview),
    observe: (location: TeamLocation) =>
      updates.stream([teamLocationKey(location)], recent(location)),
  };
});
