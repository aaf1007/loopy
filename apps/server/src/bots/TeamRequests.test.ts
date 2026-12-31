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
import { directoryFor, feedFor, replyTo } from "./TeamRequests.ts";
import { teamJob } from "./team.testkit.ts";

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
