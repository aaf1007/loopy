import { assert, it } from "@effect/vitest";
import { BotError, type TeamQuestion } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Queue from "effect/Queue";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Answers from "./TeamAnswers.ts";
import * as History from "./TeamHistory.ts";
import * as Questions from "./TeamQuestions.ts";
import { research, teamJob, preview } from "./team.testkit.ts";

const input: TeamQuestion = {
  id: teamJob.request.lead.id,
  target: {
    jobId: teamJob.request.id,
    memberId: teamJob.steps[0]!.memberId,
    fingerprint: teamJob.plan.fingerprint,
  },
  text: "What was missing?",
  includeResult: false,
};
const setup = Effect.gen(function* () {
  const history = yield* History.make;
  yield* history.reserve(teamJob);
  const changes = yield* Queue.unbounded<void>();
  const prompts: string[] = [];
  const control = {
    visible: true,
    verify: true,
    fingerprint: input.target.fingerprint,
    revokeDuringCall: false,
  };
  const guard = (allowed: boolean) =>
    allowed ? Effect.undefined : Effect.fail(new BotError({ code: "denied", message: "Denied." }));
  const service = yield* Questions.make({
    history,
    changes: Stream.fromQueue(changes),
    authority: {
      visible: () => guard(control.visible),
      prepare: () =>
        Effect.succeed({
          preview: { ...preview, plan: { ...preview.plan, fingerprint: control.fingerprint } },
          verify: Effect.suspend(() => guard(control.verify)),
        }),
    },
    answers: Answers.make({
      generateSideReply: (request) => {
        prompts.push(request.prompt);
        if (control.revokeDuringCall) control.verify = false;
        return Effect.succeed({ text: "Look for the fallback." });
      },
    }),
  });
  const finished = service.feed(input.target).pipe(
    Stream.filter((x) => !!x?.length && x.at(-1)?.status !== "asking"),
    Stream.take(1),
    Stream.runCollect,
    Effect.map((rows) => rows[0]?.at(-1)),
  );
  return { ...service, history, changes, control, prompts, finished };
});

it.effect(
  "sends only the named brief and selected result, once, with no side message in the lead record",
  () =>
    Effect.gen(function* () {
      const { ask, finished, prompts, history } = yield* setup;
      assert.isTrue(yield* Effect.isFailure(ask({ ...input, includeResult: true })));
      const work = yield* history.update(input.target.jobId, (job) => ({
        ...job,
        steps: job.steps.map((step, i) => ({
          ...step,
          phase: "completed",
          result: i ? "other-only" : "scout-only",
        })),
      }));
      yield* ask(input);
      yield* ask(input);
      assert.strictEqual((yield* finished)?.answer, "Look for the fallback.");
      yield* ask({ ...input, id: input.target.memberId, includeResult: true });
      assert.strictEqual((yield* finished)?.status, "answered");
      assert.lengthOf(prompts, 2);
      for (const prompt of prompts) {
        assert.include(prompt, input.text);
        assert.include(prompt, "expired invite");
        for (const value of ["Sam", "source-only", "other-only", "invite.ts"])
          assert.notInclude(prompt, value);
      }
      assert.notInclude(prompts[0]!, "scout-only");
      assert.include(prompts[1]!, "scout-only");
      assert.deepEqual(yield* history.get(input.target.jobId), work);
    }).pipe(Effect.scoped, Effect.provide(Sqlite.layerMemory)),
);

it.effect("rejects changed work, drops replies after revocation and clears a live feed", () =>
  Effect.gen(function* () {
    const { ask, feed, finished, prompts, control, changes } = yield* setup;
    for (const target of [
      { ...input.target, fingerprint: "a".repeat(64) },
      { ...input.target, memberId: input.id },
    ])
      assert.isTrue(yield* Effect.isFailure(ask({ ...input, target })));
    control.fingerprint = "b".repeat(64);
    assert.isTrue(yield* Effect.isFailure(ask(input)));
    assert.lengthOf(prompts, 0);
    control.fingerprint = input.target.fingerprint;
    control.revokeDuringCall = true;
    yield* ask(input);
    const exchange = yield* finished;
    assert.strictEqual(exchange?.status, "failed");
    assert.isNull(exchange?.answer);
    const states = yield* feed(input.target).pipe(
      Stream.tap(() =>
        Effect.gen(function* () {
          control.visible = false;
          yield* Queue.offer(changes, undefined);
        }),
      ),
      Stream.take(2),
      Stream.runCollect,
    );
    assert.deepEqual(states, [[exchange], null]);
    assert.isTrue(yield* Effect.isFailure(ask(input)));
    assert.lengthOf(prompts, 1);
  }).pipe(Effect.scoped, Effect.provide(Sqlite.layerMemory)),
);

it.effect("shares only an approved answer once, after completion, without reopening the job", () =>
  Effect.gen(function* () {
    const { history, ask, share, control, prompts, finished } = yield* setup;
    const choice = {
      action: "share" as const,
      id: input.id,
      target: input.target,
      text: "Edited snippet",
    };
    assert.isTrue(yield* Effect.isFailure(share(choice)));
    yield* ask(input);
    yield* finished;
    const completed = yield* history.update(input.target.jobId, (job) => ({
      ...job,
      phase: "completed",
    }));
    assert.isTrue(
      yield* Effect.isFailure(
        share({ ...choice, target: { ...choice.target, memberId: teamJob.steps[1]!.memberId } }),
      ),
    );
    control.visible = false;
    assert.isTrue(yield* Effect.isFailure(share(choice)));
    control.visible = true;
    yield* Effect.all([share(choice), share(choice)], { concurrency: 2 });
    assert.isTrue(yield* Effect.isFailure(share({ ...choice, text: "Replacement" })));
    const { excerpts, ...rest } = yield* history.get(input.target.jobId);
    assert.deepEqual(rest, completed);
    assert.isDefined(excerpts?.[0]);
    assert.deepEqual(excerpts, [
      {
        id: input.id,
        memberId: input.target.memberId,
        edited: true,
        text: choice.text,
        sharedAt: excerpts[0].sharedAt,
      },
    ]);
    assert.lengthOf(prompts, 1);
  }).pipe(Effect.scoped, Effect.provide(Sqlite.layerMemory)),
);

it.effect("keeps a research result out of side chats and the mail draft flow", () =>
  Effect.gen(function* () {
    const { ask, history, prompts } = yield* setup;
    const { id } = research;
    const memberId = research.lead.id;
    yield* history.update(id, (job) => ({
      ...job,
      request: research,
      phase: "completed",
      plan: { ...job.plan, members: [] },
      steps: [{ memberId, phase: "completed", result: "May [1]." }],
    }));
    assert.isTrue(
      yield* Effect.isFailure(ask({ ...input, target: { ...input.target, memberId } })),
    );
    assert.isEmpty(prompts);
    assert.isTrue(
      yield* Effect.isFailure(
        history.reply({
          action: "reply",
          id,
          revision: 0,
          fingerprint: input.target.fingerprint,
          change: { type: "save", text: "Unapproved follow-up" },
        }),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(Sqlite.layerMemory)),
);
