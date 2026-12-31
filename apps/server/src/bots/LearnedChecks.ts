import {
  BotError,
  type LearnedCheck,
  type LearnedCheckAction,
  type LearnedCheckReceipt,
  type LearnedCheckRef,
  type LearnedChecks,
  type ProjectId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Bots from "./BotService.ts";
import { denied } from "./checkout/FixAuthority.ts";
import { conflict } from "./checkout/FixStore.ts";
import type * as Fixes from "./checkout/PrivateFixes.ts";
import { isCurrent, suggests, type LearnedNote } from "./LearnedNotes.ts";
import type * as Checks from "./ProjectChecks.ts";
import type * as Repairs from "./ProjectRepairs.ts";
import type * as Authority from "./RepairAuthority.ts";

export const make = Effect.fn("LearnedChecks.make")(function* ({
  authority,
  checks,
  fixes,
  repairs,
}: {
  authority: Pick<Effect.Success<typeof Authority.make>, "scope" | "changes">;
  checks: Pick<Effect.Success<typeof Checks.make>, "baseline">;
  fixes: Pick<Fixes.Service, "kept" | "keptChanges">;
  repairs: Pick<Effect.Success<ReturnType<typeof Repairs.make>>, "kept" | "keptChanges" | "source">;
}) {
  const bots = yield* Bots.BotService;

  const reader = Effect.fn("LearnedChecks.reader")(function* (id: string) {
    const profile = yield* bots.get(id);
    const saved = yield* bots.readLearned(id);
    const suggestions = profile.memoryMode === "manual" ? "manual" : saved.paused ? "paused" : "on";
    const seen = new Map<ProjectId, Effect.Success<ReturnType<typeof bots.learnedAccess>>>();
    const access = Effect.fn("LearnedChecks.access")(function* (projectId: ProjectId) {
      const known = seen.get(projectId);
      if (known !== undefined) return known;
      const now = yield* bots.learnedAccess(id, projectId);
      seen.set(projectId, now);
      return now;
    });
    const source = (ref: LearnedCheckRef) =>
      ref.kind === "file"
        ? repairs.source(ref.jobId, ref.test).pipe(Effect.orElseSucceed(() => null))
        : Effect.succeed(null);
    // Nothing is stored for a suggestion. It lasts only while the kept result still verifies under
    // the conditions it passed in.
    const offers = Effect.gen(function* () {
      if (!profile.enabled || suggestions !== "on") return [];
      const kept = [...(yield* fixes.kept(id)), ...(yield* repairs.kept(id))].sort((a, b) =>
        b.passedAt.localeCompare(a.passedAt),
      );
      const eligible = [];
      for (const { conditions, ...ref } of kept) {
        const project = yield* access(ref.projectId);
        if (project?.access !== conditions || !suggests(saved.notes, ref.key, project.access))
          continue;
        eligible.push({ ref, access: project.access, title: project.title, setup: project.setup });
      }
      const found = [];
      for (const group of Map.groupBy(eligible, (offer) => offer.ref.key).values()) {
        const newest = group[0]!;
        const earlier = group.find(({ ref }) => ref.jobId !== newest.ref.jobId)?.ref;
        found.push({
          ...newest,
          priorPass: earlier && {
            jobId: earlier.jobId,
            baseSha: earlier.baseSha,
            revision: earlier.revision,
            passedAt: earlier.passedAt,
          },
        });
      }
      return found;
    });
    return { profile, saved, suggestions, access, source, offers } as const;
  });

  const view = Effect.fn("LearnedChecks.view")(function* (
    id: string,
  ): Effect.fn.Return<LearnedChecks, BotError> {
    const { saved, suggestions, access, source, offers } = yield* reader(id);
    const texts = new Map(
      (yield* bots.learnedTexts(
        id,
        saved.notes.filter((note) => note.status !== "declined"),
      )).map((note) => [note.version, note.text]),
    );
    const rows: LearnedCheck[] = [];
    for (const { ref, title, setup, priorPass } of yield* offers)
      rows.push({
        ...ref,
        ...(priorPass && { priorPass }),
        setup,
        projectTitle: title,
        check: yield* source(ref),
        status: "suggested",
      });
    for (const note of saved.notes) {
      const { access: _access, updatedAt: _updatedAt, status, version, ...ref } = note;
      const project = yield* access(note.projectId);
      const shared = {
        ...ref,
        version,
        projectTitle: project?.title ?? null,
        ...(project ? { setup: project.setup, approvedSetupId: note.access } : {}),
        check: project ? yield* source(ref) : null,
      };
      if (status === "declined") rows.push({ ...shared, status });
      else
        rows.push({
          ...shared,
          status,
          text: texts.get(version) ?? "",
          current: isCurrent(note, project?.access),
        });
    }
    return { revision: saved.revision, suggestions, checks: rows };
  });

  /** Reads one tracked file in the user's own checkout. It never starts a worker. */
  const observe = Effect.fn("LearnedChecks.observe")(function* (
    id: string,
    note: LearnedNote | undefined,
    reviewedSetup: string | undefined,
  ) {
    if (note?.status !== "active") return yield* conflict();
    if (note.kind !== "file")
      return yield* new BotError({
        code: "unsupported",
        message: "Run this check from a private repair request.",
      });
    const { profile, access, source } = yield* reader(id);
    if (!profile.enabled) return yield* denied();
    const owner = { kind: "home" as const, id, revision: profile.revision };
    const { workspaceRoot } = yield* authority.scope(owner, note.projectId);
    const project = yield* access(note.projectId);
    if (!project || (reviewedSetup !== undefined && reviewedSetup !== project.access))
      return yield* conflict();
    const check = yield* source(note);
    if (!check) return yield* conflict();
    const { before, baseSha } = yield* checks.baseline(workspaceRoot, check);
    yield* authority.scope(owner, note.projectId);
    if (!before) return yield* conflict();
    return { observation: before, access: project.access, baseSha };
  });

  const verifyOffer = Effect.fn("LearnedChecks.verifyOffer")(function* (
    id: string,
    ref: LearnedCheckRef,
    access: string,
  ) {
    const candidates = yield* (ref.kind === "file" ? repairs : fixes).kept(id, ref.jobId);
    const current = candidates.find((candidate) => candidate.jobId === ref.jobId);
    if (
      !current ||
      current.key !== ref.key ||
      current.revision !== ref.revision ||
      current.baseSha !== ref.baseSha ||
      current.passedAt !== ref.passedAt ||
      current.conditions !== access
    )
      return yield* conflict();
  });

  const action = Effect.fn("LearnedChecks.action")(function* (
    input: LearnedCheckAction,
  ): Effect.fn.Return<LearnedCheckReceipt, BotError> {
    const { saved, offers } = yield* reader(input.id);
    if (saved.revision !== input.revision) return yield* conflict();
    switch (input.action) {
      case "accept":
      case "decline": {
        const offer = (yield* offers).find(
          ({ ref }) =>
            ref.key === input.key && ref.jobId === input.jobId && ref.revision === input.tested,
        );
        if (!offer) return yield* conflict();
        const { ref, access } = offer;
        if (input.action === "decline") {
          return { revision: yield* bots.changeLearned(input, { action: "decline", ref, access }) };
        }
        if (input.setupId !== access) return yield* conflict();
        const verify = verifyOffer(input.id, ref, access);
        return {
          revision: yield* bots.changeLearned(
            input,
            { action: "accept", ref, access, verify },
            input.text,
          ),
        };
      }
      case "check":
      case "renew": {
        const { version } = input;
        const note = saved.notes.find((entry) => entry.version === version);
        const { observation, access, baseSha } = yield* observe(
          input.id,
          note,
          input.action === "renew" ? input.setupId : undefined,
        );
        if (input.action === "check" || !observation.passed)
          return { revision: saved.revision, observation };
        const { revision, checkedAt: passedAt } = observation;
        const change = { action: input.action, version, access, baseSha, revision, passedAt };
        return { revision: yield* bots.changeLearned(input, change), observation };
      }
      case "edit":
        return { revision: yield* bots.changeLearned(input, input, input.text) };
      default:
        return { revision: yield* bots.changeLearned(input, input) };
    }
  });

  const feed = ({ id }: { id: string }) =>
    Stream.mergeAll(
      [bots.learnedChanges(id), fixes.keptChanges, repairs.keptChanges, authority.changes],
      { concurrency: "unbounded" },
    ).pipe(
      // One read answers any burst of changes that arrived during the last one.
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.mapEffect(() => view(id)),
      Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
    );
  return { action, feed };
});
