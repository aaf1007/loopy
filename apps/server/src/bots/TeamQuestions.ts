import type { BotError, TeamQuestion, TeamQuestionTarget, TeamAction } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { conflict } from "./checkout/FixStore.ts";
import type * as TeamHistory from "./TeamHistory.ts";
import type * as TeamAuthority from "./TeamAuthority.ts";
import type * as TeamAnswers from "./TeamAnswers.ts";
import * as TeamSideHistory from "./TeamSideHistory.ts";

export const make = Effect.fn("TeamQuestions.make")(function* ({
  history,
  authority,
  answers,
  changes,
}: {
  history: Pick<Effect.Success<typeof TeamHistory.make>, "get" | "share">;
  authority: ReturnType<typeof TeamAuthority.make>;
  answers: Pick<ReturnType<typeof TeamAnswers.make>, "question">;
  changes: Stream.Stream<void, BotError>;
}) {
  const scope = yield* Effect.scope;
  const chats = yield* TeamSideHistory.make;
  const resolve = Effect.fn("TeamQuestions.resolve")(function* (target: TeamQuestionTarget) {
    const job = yield* history.get(target.jobId);
    if (
      job.request.research ||
      job.plan.fingerprint !== target.fingerprint ||
      !job.steps.some((s) => s.memberId === target.memberId)
    )
      return yield* conflict();
    yield* authority.visible(job);
    return job;
  });
  const feed = (target: TeamQuestionTarget) =>
    chats.observe(target).pipe(
      Stream.switchMap((rows) =>
        Stream.merge(Stream.succeed(undefined), changes).pipe(
          Stream.mapEffect(() =>
            resolve(target).pipe(
              Effect.as(rows),
              Effect.orElseSucceed(() => null),
            ),
          ),
        ),
      ),
      Stream.catch(() => Stream.succeed(null)),
    );
  const ask = Effect.fn("TeamQuestions.ask")(function* (input: TeamQuestion) {
    const { target } = input;
    const job = yield* resolve(target);
    if (input.includeResult && !job.steps.find((s) => s.memberId === target.memberId)?.result)
      return yield* conflict();
    const ready = yield* authority.prepare(job.request);
    if (ready.preview.plan.fingerprint !== target.fingerprint) return yield* conflict();
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        if (!(yield* chats.reserve(input))) return;
        yield* ready.verify.pipe(
          Effect.andThen(() => answers.question(job, input)),
          Effect.tap(() => ready.verify),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.succeed(null),
          ),
          Effect.flatMap((answer) => chats.finish(input, answer)),
          Effect.interruptible,
          Effect.forkIn(scope),
        );
      }),
    );
    return { id: input.id };
  });
  const share = Effect.fn("TeamQuestions.share")(function* ({
    target,
    id,
    text,
  }: Extract<TeamAction, { action: "share" }>) {
    const job = yield* resolve(target);
    const selected = (yield* chats.recent(target)).find((message) => message.id === id);
    if (!selected?.answer || selected.status !== "answered") return yield* conflict();
    yield* authority.visible(job);
    yield* history.share(job, {
      id,
      memberId: target.memberId,
      text,
      edited: text !== selected.answer,
      sharedAt: DateTime.formatIso(yield* DateTime.now),
    });
    return { id };
  });
  return { feed, ask, share };
});
