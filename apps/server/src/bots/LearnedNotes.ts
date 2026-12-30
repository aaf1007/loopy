import {
  BotError,
  IsoDateTime,
  LearnedCheckRef,
  type BotGrant,
  type BotNote,
  type FixProposal,
  type ProjectCheck,
  type ProjectId,
  type ProjectScript,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { conflict, type BotStore } from "./BotStore.ts";
import { hash } from "./checkout/Checkout.ts";
import { checkId } from "./checkout/CheckoutBrowser.ts";

/** Identify a kept result by its project and exact test, so a repeat of the same check is not offered twice. */
export type KeptCheck = LearnedCheckRef & { conditions: string };
export function keptCheck(kept: Omit<KeptCheck, "key">): KeptCheck {
  return {
    ...kept,
    passedIn: "worktree",
    key: hash(JSON.stringify([kept.projectId, kept.kind, kept.test])),
  };
}
export const fileTest = ({ path, expectation, text }: ProjectCheck) =>
  hash(JSON.stringify([path, expectation, text]));

const LearnedNote = Schema.Struct({
  ...LearnedCheckRef.fields,
  version: Schema.String.check(Schema.isUUID()),
  status: Schema.Literals(["active", "archived", "declined"]),
  /** Fingerprint of the project commands and bot tools in place when the user approved this. */
  access: LearnedCheckRef.fields.key,
  updatedAt: IsoDateTime,
});
export type LearnedNote = typeof LearnedNote.Type;
const Learned = Schema.Struct({
  revision: Schema.Int,
  paused: Schema.Boolean,
  notes: Schema.Array(LearnedNote),
});
export type Learned = typeof Learned.Type;

type NoteChange =
  | {
      action: "accept";
      ref: LearnedCheckRef;
      access: string;
      verify: Effect.Effect<void, BotError>;
    }
  | { action: "decline"; ref: LearnedCheckRef; access: string }
  | ({ action: "renew"; version: string; access: string } & Pick<
      LearnedCheckRef,
      "baseSha" | "revision" | "passedAt"
    >)
  | { action: "edit" | "forget" | "restore" | "reconsider"; version: string };
export type LearnedChange =
  | NoteChange
  | { action: "pause" | "resume" }
  | { action: "forgetProject"; projectId: ProjectId; botRevision: number };

const decode = Schema.decodeEffect(Schema.fromJsonString(Learned));
const encode = Schema.encodeEffect(Schema.fromJsonString(Learned));
const isBotError = Schema.is(BotError);
const failure = (cause: unknown) =>
  isBotError(cause)
    ? cause
    : new BotError({ code: "storage", message: "Could not read or save this bot’s checks." });

/** An upgraded checkout test is a different test, even if the user approved the old one. */
export const isCurrent = (note: LearnedNote, access: string | undefined) =>
  note.access === access && (note.kind === "file" || note.test === checkId);

function accessOf(
  project: { workspaceRoot: string; scripts: readonly ProjectScript[] },
  grants: readonly BotGrant[],
  connectors: readonly { id: string; revision: number }[],
) {
  const tools = grants.map(({ id, revision, tools }) => [
    id,
    revision,
    tools,
    connectors.find((entry) => entry.id === id)?.revision ?? null,
  ]);
  return hash(JSON.stringify([project.workspaceRoot, project.scripts, tools]));
}

function applyLearnedChange(
  notes: readonly LearnedNote[],
  change: NoteChange,
  version: string,
  updatedAt: string,
): readonly LearnedNote[] | null {
  const archive = (key: string) =>
    notes.map((note) =>
      note.key === key && note.status === "active"
        ? { ...note, status: "archived" as const }
        : note,
    );
  if ("ref" in change) {
    const { ref, access } = change;
    if (!suggests(notes, ref.key, access)) return null;
    const status = change.action === "accept" ? ("active" as const) : ("declined" as const);
    const rest = status === "active" ? archive(ref.key) : notes;
    return [{ ...ref, access, version, status, updatedAt }, ...rest];
  }
  const current = notes.find((note) => note.version === change.version);
  const required =
    change.action === "restore"
      ? "archived"
      : change.action === "reconsider"
        ? "declined"
        : "active";
  if (current?.status !== required) return null;
  switch (change.action) {
    case "edit":
      return [{ ...current, version, updatedAt }, ...archive(current.key)];
    case "forget":
      return archive(current.key);
    case "reconsider":
      return notes.filter((note) => note !== current);
    case "restore":
      return [
        { ...current, status: "active", updatedAt },
        ...archive(current.key).filter((note) => note.version !== current.version),
      ];
    case "renew": {
      const { access, baseSha, revision, passedAt } = change;
      return notes.map((note) =>
        note === current
          ? { ...note, access, baseSha, revision, passedAt, passedIn: "project" as const }
          : note,
      );
    }
  }
}

/** Offer a check once. Ask again only when an approved one no longer matches the project. */
export function suggests(notes: readonly LearnedNote[], key: string, access: string) {
  const known = notes.filter((note) => note.key === key);
  if (known.some((note) => note.status === "declined")) return false;
  const active = known.find((note) => note.status === "active");
  return active ? !isCurrent(active, access) : known.length === 0;
}

// The evidence index has its own review revision, independent of edits to ordinary notes.
export const makeLearnedNotes = Effect.fn("LearnedNotes.make")(function* (store: BotStore) {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectStoreV2;
  const random = yield* SecureRandom.SecureRandom;
  const updates = yield* Reactivity.make;

  const read = Effect.fn("LearnedNotes.read")(function* (botId: string) {
    const [row] = yield* sql<{
      payload: string;
    }>`SELECT payload FROM bot_checks WHERE bot_id=${botId}`;
    return row
      ? yield* decode(row.payload)
      : ({ revision: 0, paused: false, notes: [] } satisfies Learned);
  }, Effect.mapError(failure));

  const access = Effect.fn("LearnedNotes.access")(function* (botId: string, projectId: ProjectId) {
    const project = Option.getOrNull(yield* projects.get(projectId));
    if (!project || project.archivedAt !== null) return null;
    const { grants } = yield* store.profile(botId);
    const access = accessOf(project, grants, yield* store.connectors());
    return {
      title: project.title,
      workspaceRoot: project.workspaceRoot,
      access,
      setup: {
        id: access,
        scripts: project.scripts.length,
        tools: grants.reduce((count, grant) => count + grant.tools.length, 0),
      },
    };
  }, Effect.mapError(failure));

  /** What a kept pass was checked under, for the bot that did the work or the Home that asked. */
  const conditions = Effect.fn("LearnedNotes.conditions")(function* ({
    worker,
    origin,
    projectId,
  }: Pick<FixProposal, "worker" | "origin" | "projectId">) {
    const botId = worker?.id ?? (origin.kind === "home" ? origin.id : null);
    const now = botId ? yield* access(botId, projectId) : null;
    return now ? { conditions: now.access } : {};
  });

  const change = Effect.fn("LearnedNotes.change")(function* (
    { id, revision }: { id: string; revision: number },
    input: LearnedChange,
    text?: string,
  ) {
    const version = yield* random.uuidV4();
    const at = DateTime.formatIso(yield* DateTime.now);
    if (text !== undefined) yield* store.writeText(id, version, "MEMORY.md", text);
    const commit = Effect.gen(function* () {
      const current = yield* read(id);
      if (current.revision !== revision) return yield* conflict();
      let next: Learned = { ...current, revision: revision + 1 };
      if (input.action === "forgetProject") {
        const profile = yield* store.profile(id);
        if (profile.revision !== input.botRevision) return yield* conflict();
        const selected = (entry: { projectId: ProjectId | null; status: string }) =>
          entry.projectId === input.projectId && entry.status === "active";
        const archive = <T extends { projectId: ProjectId | null; status: string }>(note: T) =>
          selected(note) ? { ...note, status: "archived" as const } : note;
        if (profile.notes.some(selected)) {
          yield* store.saveProfile({
            ...profile,
            revision: profile.revision + 1,
            workRevision: profile.workRevision ?? profile.revision,
            notes: profile.notes.map(archive),
          });
        } else if (!current.notes.some(selected)) return yield* conflict();
        next = { ...next, notes: current.notes.map(archive) };
      } else if ("ref" in input || "version" in input) {
        const notes = applyLearnedChange(current.notes, input, version, at);
        if (!notes) return yield* conflict();
        next = { ...next, notes };
      } else next = { ...next, paused: input.action === "pause" };
      if (input.action === "accept" || input.action === "renew") {
        const project =
          "ref" in input
            ? input.ref.projectId
            : current.notes.find((note) => note.version === input.version)?.projectId;
        // The evidence was read before this transaction. Refuse it if the project or tools moved since.
        const now = project ? yield* access(id, project) : null;
        const profile = yield* store.profile(id);
        if (!profile.enabled || now?.access !== input.access) return yield* conflict();
        if (input.action === "accept" && (profile.memoryMode !== "ask" || current.paused))
          return yield* conflict();
      }
      const payload = yield* encode(next);
      const rows =
        revision === 0
          ? yield* sql`INSERT INTO bot_checks (bot_id,revision,payload) VALUES (${id},1,${payload})
            ON CONFLICT DO NOTHING RETURNING bot_id`
          : yield* sql`UPDATE bot_checks SET revision=${revision + 1},payload=${payload}
            WHERE bot_id=${id} AND revision=${revision} RETURNING bot_id`;
      if (!rows.length) return yield* conflict();
      return next.revision;
    });
    // Stage the wording first. Re-read the exact kept proof just before the write, outside SQLite.
    const verify = input.action === "accept" ? input.verify : Effect.void;
    const saved = yield* verify.pipe(
      Effect.andThen(sql.withTransaction(commit)),
      Effect.tapError(() =>
        text === undefined ? Effect.void : store.discardSuggestion(id, version),
      ),
    );
    yield* sql.afterCommit(updates.invalidate(["checks:" + id]));
    return saved;
  }, Effect.mapError(failure));

  const texts = (botId: string, notes: readonly LearnedNote[]) =>
    store.readNotes(
      botId,
      notes.map(({ version, projectId, updatedAt }) => ({
        id: version,
        version,
        projectId,
        updatedAt,
        sourceThreadId: null,
        status: "active" as const,
      })),
    );

  /** Approved checks for this exact bot and project, while their conditions still hold. */
  const recall = Effect.fn("LearnedNotes.recall")(function* (
    botId: string,
    projectId: ProjectId,
  ): Effect.fn.Return<readonly BotNote[], BotError> {
    const { notes } = yield* read(botId);
    const active = notes.filter((note) => note.status === "active" && note.projectId === projectId);
    if (!active.length) return [];
    const now = yield* access(botId, projectId);
    return yield* texts(
      botId,
      active.filter((note) => isCurrent(note, now?.access)),
    );
  });
  return {
    read,
    access,
    conditions,
    change,
    texts,
    recall,
    changes: (botId: string) => updates.stream(["checks:" + botId], Effect.void),
  };
});
