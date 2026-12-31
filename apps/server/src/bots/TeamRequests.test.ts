import { assert, it } from "@effect/vitest";
import { BotError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { feedFor } from "./TeamRequests.ts";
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
