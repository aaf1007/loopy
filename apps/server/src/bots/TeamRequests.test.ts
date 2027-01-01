import { assert, it } from "@effect/vitest";
import {
  BotError,
  type BotDirectory,
  clientRpcRequiredScopes,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as History from "./TeamHistory.ts";
import { directoryFor, feedFor, replyTo, mailFor } from "./TeamRequests.ts";
import { research, teamJob } from "./team.testkit.ts";

it.effect("hides restricted results immediately while preserving the live group Stop target", () =>
  Effect.gen(function* () {
    const access = yield* Queue.unbounded<void>();
    let enabled = true;
    const feed = feedFor(
      { observe: () => Stream.succeed([teamJob]) },
      {
        visible: () =>
          enabled
            ? Effect.undefined
            : Effect.fail(new BotError({ code: "denied", message: "hidden" })),
      },
      Stream.fromQueue(access),
    );
    const changes = yield* feed({ leadId: teamJob.request.lead.id, threadId: null }).pipe(
      Stream.tap(() =>
        Effect.gen(function* () {
          enabled = !enabled;
          yield* Queue.offer(access, undefined);
        }),
      ),
      Stream.take(3),
      Stream.runCollect,
    );
    assert.deepEqual(changes, [
      [teamJob],
      [{ id: teamJob.request.id, createdAt: teamJob.createdAt, phase: "restricted", active: true }],
      [teamJob],
    ]);
  }),
);

it.effect("sends excerpts only to a research-aware client with current Home access", () =>
  Effect.gen(function* () {
    const job = { ...teamJob, request: research };
    let allowed = true;
    const feed = feedFor(
      { observe: () => Stream.succeed([job]) },
      {
        visible: () =>
          allowed
            ? Effect.undefined
            : Effect.fail(new BotError({ code: "denied", message: "hidden" })),
      },
      Stream.never,
    );
    const read = (includeResearch?: true) =>
      feed({
        leadId: research.lead.id,
        threadId: null,
        ...(includeResearch && { includeResearch }),
      }).pipe(Stream.take(1), Stream.runCollect);
    const hidden = [
      [{ id: research.id, phase: "restricted" as const, createdAt: job.createdAt, active: true }],
    ];
    assert.deepEqual(yield* read(), hidden);
    assert.deepEqual(yield* read(true), [[job]]);
    allowed = false;
    assert.deepEqual(yield* read(true), hidden);
  }),
);

it.effect("only shares status and a draft flag with authorized viewers", () =>
  Effect.gen(function* () {
    const data: BotDirectory = {
      bots: [
        {
          ...teamJob.request.lead,
          name: "Loopy",
          avatar: "Sunny",
          pending: 0,
          enabled: true,
          toolCount: 0,
          homeThreadId: null,
          needsReview: false,
          modelSelection: null,
        },
      ],
      connectors: [],
    };
    const access = yield* Queue.unbounded<void>();
    let canView = true;
    const directory = directoryFor(
      Stream.succeed([
        {
          ...teamJob,
          phase: "completed" as const,
          replyDraft: { revision: 1, text: "Local only", discarded: false },
        },
      ]),
      {
        visible: () =>
          canView
            ? Effect.undefined
            : Effect.fail(new BotError({ code: "denied", message: "hidden" })),
      },
      Stream.fromQueue(access),
    );
    const scopes = clientRpcRequiredScopes(WS_METHODS.botsTeamFeed, {});
    const source = Stream.succeed(data).pipe(Stream.concat(Stream.never));
    for (const omitted of scopes) {
      assert.strictEqual(
        directory(
          source,
          scopes.filter((scope) => scope !== omitted),
        ),
        source,
      );
    }
    const changes = yield* directory(source, scopes).pipe(
      Stream.tap(() =>
        Effect.gen(function* () {
          canView = false;
          yield* Queue.offer(access, undefined);
        }),
      ),
      Stream.take(2),
      Stream.runCollect,
    );
    assert.deepEqual(changes, [
      {
        ...data,
        bots: [
          {
            ...data.bots[0],
            teamProgress: [
              {
                phase: "completed",
                reviewDraft: true,
                threadId: null,
                count: 2,
                createdAt: teamJob.createdAt,
              },
            ],
          },
        ],
      },
      data,
    ]);
  }),
);

it.effect("edits only the reviewed Home reply and rejects a stale, hidden or discarded edit", () =>
  Effect.gen(function* () {
    const history = yield* History.make;
    let enabled = true;
    const update = replyTo(history, {
      visible: () =>
        enabled
          ? Effect.undefined
          : Effect.fail(new BotError({ code: "denied", message: "hidden" })),
    });
    const save = {
      action: "reply" as const,
      id: teamJob.request.id,
      fingerprint: teamJob.plan.fingerprint,
      revision: 0,
      change: { type: "save" as const, text: "First draft." },
    };
    yield* history.reserve(teamJob);
    assert.isTrue(yield* Effect.isFailure(update(save)));
    const completed = yield* history.update(save.id, (job) => ({ ...job, phase: "completed" }));
    assert.isTrue(yield* Effect.isFailure(update({ ...save, fingerprint: "b".repeat(64) })));
    yield* update(save);
    const edit = {
      ...save,
      revision: 1,
      change: { type: "save" as const, text: "Only the reviewed edit." },
    };
    enabled = false;
    assert.isTrue(yield* Effect.isFailure(update(edit)));
    enabled = true;
    yield* update(edit);
    assert.isTrue(yield* Effect.isFailure(update(edit)));
    yield* update({ ...save, revision: 2, change: { type: "discard" } });
    assert.isTrue(yield* Effect.isFailure(update({ ...edit, revision: 3 })));
    const reloaded = yield* History.make;
    assert.isTrue((yield* reloaded.get(save.id)).replyDraft?.discarded);
    yield* update({ ...save, revision: 3, change: { type: "restore" } });
    assert.deepEqual(yield* history.get(save.id), {
      ...completed,
      replyDraft: { revision: 4, text: edit.change.text, discarded: false },
    });
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect.each(["confirmed", "unknown"] as const)(
  "only an explicit, current confirmation can dispatch a team reply (%s)",
  (expected) =>
    Effect.gen(function* () {
      const history = yield* History.make;
      const { request, plan } = teamJob;
      let stale = true;
      let allowed = false;
      let calls = 0;
      let grants = 0;
      const act = mailFor(
        history,
        {
          prepare: () =>
            Effect.succeed({
              preview: { plan: stale ? { ...plan, fingerprint: "b".repeat(64) } : plan, files: [] },
              verify: Effect.suspend(() =>
                allowed
                  ? Effect.undefined
                  : Effect.fail(new BotError({ code: "denied", message: "hidden" })),
              ),
            }),
        },
        {
          authorizeMail: ({ bot, envelope, text }) =>
            Effect.sync(() => {
              assert.deepEqual(bot, request.lead);
              grants++;
              return { ...envelope, text };
            }),
          dispatch: ({ bot, envelope, text }, claim) =>
            Effect.gen(function* () {
              assert.deepEqual(bot, request.lead);
              yield* claim;
              calls++;
              assert.strictEqual(envelope.to, "sam@example.invalid");
              assert.strictEqual(text, "Thanks!");
              return expected;
            }),
        },
      );
      const review = {
        id: request.id,
        fingerprint: plan.fingerprint,
        action: "mail" as const,
        command: "review" as const,
        revision: 1,
        envelope: {
          key: "mail-01",
          version: "a",
          operation: "send" as const,
          subject: "Snoodle invite",
          from: "maya@example.invalid",
          to: "sam@example.invalid",
        },
        text: "Thanks!",
      };
      yield* history.reserve(teamJob);
      yield* history.update(request.id, (job) => ({
        ...job,
        phase: "partial",
        replyDraft: { text: "Private reply", revision: 1, discarded: false },
      }));
      yield* Effect.flip(act(review));
      stale = false;
      allowed = true;
      yield* act(review);
      assert.strictEqual(grants, 1);
      assert.strictEqual(calls, 0);
      const confirm = { ...review, command: "confirm" as const, revision: 2 };
      allowed = false;
      yield* Effect.flip(act(confirm));
      allowed = true;
      yield* Effect.flip(act({ ...confirm, text: "Do something else." }));
      assert.strictEqual(calls, 0);
      yield* act(confirm);
      yield* Effect.flip(act(confirm));
      assert.strictEqual(calls, 1);
      assert.strictEqual((yield* history.get(request.id)).replyDraft?.mail?.state, expected);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
