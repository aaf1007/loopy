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
import { directoryFor, feedFor } from "./TeamRequests.ts";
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

it.effect("only advertises a visible team count to sessions with full feed access", () =>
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
      Stream.succeed([teamJob]),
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
                phase: "running",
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
