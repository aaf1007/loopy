import { type TeamAction, type TeamJob, type TeamStep, teamJobActive } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as TeamAuthority from "./TeamAuthority.ts";
import type * as TeamAnswers from "./TeamAnswers.ts";
import type * as TeamHistory from "./TeamHistory.ts";
import { conflict } from "./checkout/FixStore.ts";

type History = Effect.Success<typeof TeamHistory.make>;
type Authority = ReturnType<typeof TeamAuthority.make>;
type Ready = Effect.Success<ReturnType<Authority["prepare"]>>;
type Signals = Map<string, Deferred.Deferred<void>>;
const pending = ({ phase }: TeamStep) => phase === "queued" || phase === "running";
function finish(job: TeamJob, phase: "failed" | "stopped", memberId?: string): TeamJob {
  const steps = job.steps.map((step) =>
    pending(step) && (!memberId || step.memberId === memberId) ? { ...step, phase } : step,
  );
  return { ...job, steps, phase: memberId ? job.phase : phase };
}

export const make = Effect.fn("TeamRunner.make")(function* ({
  history,
  answers,
  authority,
}: {
  history: History;
  answers: Pick<ReturnType<typeof TeamAnswers.make>, "answer" | "review">;
  authority: Pick<Authority, "prepare">;
}) {
  const scope = yield* Effect.scope;
  const controls = new Map<string, Signals>();
  const execute = Effect.fn("TeamRunner.execute")(function* (
    job: TeamJob,
    ready: Ready,
    signals: Signals,
  ) {
    const { id, lead } = job.request;
    const work = Effect.fn("TeamRunner.work")(function* (memberId: string) {
      const current = yield* history.update(id, (row) => ({
        ...row,
        steps: row.steps.map((step) =>
          step.memberId === memberId && step.phase === "queued"
            ? { ...step, phase: "running" }
            : step,
        ),
      }));
      if (
        !teamJobActive(current) ||
        !current.steps.some((s) => s.memberId === memberId && s.phase === "running")
      )
        return;
      const result = yield* ready.verify.pipe(
        Effect.andThen(() => answers.answer(job.request, ready.preview, memberId)),
        Effect.tap(() => ready.verify),
        Effect.orElseSucceed(() => null),
      );
      yield* history.update(id, (row) => ({
        ...row,
        steps: row.steps.map((step) =>
          step.memberId === memberId && step.phase === "running"
            ? { ...step, result, phase: result ? "completed" : "failed" }
            : step,
        ),
      }));
    });
    yield* Effect.forEach(
      job.steps,
      (step) => Effect.raceFirst(Deferred.await(signals.get(step.memberId)!), work(step.memberId)),
      { concurrency: 2, discard: true },
    );
    const current = yield* history.update(id, (row) => {
      const answer = row.steps.find((step) => step.result)?.result;
      if (answer && row.request.research) {
        const allCited = row.request.research.every((_, index) =>
          answer.includes(`[${index + 1}]`),
        );
        return { ...row, phase: allCited ? "completed" : "partial" };
      }
      if (answer) return { ...row, phase: "reviewing" };
      return finish(
        row,
        row.steps.every((step) => step.phase === "stopped") ? "stopped" : "failed",
      );
    });
    if (current.phase !== "reviewing") return;
    const review = yield* ready.verify.pipe(
      Effect.andThen(() => answers.review(current)),
      Effect.tap(() => ready.verify),
      Effect.orElseSucceed(() => null),
      Effect.raceFirst(Effect.as(Deferred.await(signals.get(lead.id)!), null)),
    );
    yield* history.update(id, (row) => ({
      ...row,
      review,
      phase:
        review && row.steps.every((step) => step.phase === "completed") ? "completed" : "partial",
    }));
  });

  const start = Effect.fn("TeamRunner.start")(function* ({
    request,
    fingerprint,
  }: Extract<TeamAction, { action: "start" }>) {
    const ready = yield* authority.prepare(request);
    if (fingerprint !== ready.preview.plan.fingerprint) return yield* conflict();
    const job: TeamJob = {
      request,
      plan: ready.preview.plan,
      createdAt: DateTime.formatIso(yield* DateTime.now),
      steps: request.briefs.map(({ member }) => ({
        memberId: member.id,
        phase: "queued",
        result: null,
      })),
      phase: "running",
      review: null,
    };
    const signals: Signals = new Map();
    for (const member of [request.lead, ...request.briefs.map((brief) => brief.member)])
      signals.set(member.id, yield* Deferred.make<void>());
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        if (!(yield* history.reserve(job))) return;
        controls.set(request.id, signals);
        yield* execute(job, ready, signals).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : history.update(request.id, (row) => finish(row, "failed")).pipe(Effect.ignore),
          ),
          Effect.ensuring(Effect.sync(() => controls.delete(request.id))),
          Effect.forkIn(scope),
        );
      }),
    );
    return { id: request.id };
  });
  const stop = Effect.fn("TeamRunner.stop")(function* ({
    id,
    memberId,
  }: Extract<TeamAction, { action: "stop" }>) {
    const current = yield* history.update(id, (row) => finish(row, "stopped", memberId));
    if (memberId && !current.steps.some((step) => step.memberId === memberId))
      return yield* conflict();
    const signals = controls.get(id);
    if (signals)
      for (const [key, signal] of signals)
        if (!memberId || memberId === key) yield* Deferred.succeed(signal, undefined);
    return { id };
  }, Effect.uninterruptible);
  return {
    action: (input: Extract<TeamAction, { action: "start" | "stop" }>) =>
      input.action === "start" ? start(input) : stop(input),
  };
});
