import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { make } from "./TeamAnswers.ts";
import { preview, research, teamJob as job } from "./team.testkit.ts";

it.effect("sends each teammate one brief and limits the lead to the briefs and outcomes", () =>
  Effect.gen(function* () {
    const prompts: string[] = [];
    const { answer, review } = make({
      generateSideReply: (input) => {
        const { model, instanceId, destination } = job.request.model;
        assert.deepEqual(input.modelSelection, { instanceId, model });
        assert.strictEqual(input.destination, destination);
        assert.strictEqual(input.projectId, prompts.length === 1 ? null : job.request.projectId);
        prompts.push(input.prompt);
        return Effect.succeed({ text: "  Reviewed.  " });
      },
    });
    for (const member of job.plan.members)
      assert.strictEqual(yield* answer(job.request, preview, member.id), "Reviewed.");
    yield* review({
      ...job,
      steps: job.steps.map((step, i) =>
        i === 0
          ? { ...step, phase: "completed", result: "Needs a fallback." }
          : { ...step, phase: "failed" },
      ),
    });
    const [scout, echo, lead] = prompts;
    for (const value of ["invite.ts", "Snoodle", "source-only", job.plan.sourceRevision!]) {
      assert.include(scout!, value);
      assert.notInclude(echo!, value);
      assert.notInclude(lead!, value);
    }
    assert.notInclude(scout!, "Sam");
    assert.notInclude(echo!, "expired invite");
    assert.include(echo!, "Sam");
    for (const expected of [
      "Loopy",
      "Needs a fallback.",
      "failed",
      "Draft a thank-you",
      "expired invite",
    ])
      assert.include(lead!, expected);
  }),
);

it.effect("rejects missing evidence, unknown teammates and an empty model reply", () =>
  Effect.gen(function* () {
    const service = make({ generateSideReply: () => Effect.die("unexpected model call") });
    const scout = job.plan.members[0]!.id;
    assert.isTrue(
      yield* Effect.isFailure(service.answer(job.request, { ...preview, files: [] }, scout)),
    );
    assert.isTrue(yield* Effect.isFailure(service.answer(job.request, preview, "other")));
    assert.isTrue(yield* Effect.isFailure(service.review(job)));
    for (const api of [{}, { generateSideReply: () => Effect.succeed({ text: "   " }) }]) {
      assert.isTrue(yield* Effect.isFailure(make(api).answer(job.request, preview, scout)));
    }
  }),
);

it.effect("research shares only supplied sources and requires references to those sources", () =>
  Effect.gen(function* () {
    let text = "May [1].";
    const service = make({
      generateSideReply(input) {
        assert.isNull(input.projectId);
        assert.include(input.prompt, "When do captions ship?");
        assert.include(input.prompt, "Captions will ship in May.");
        assert.notInclude(input.prompt, "source-only");
        assert.notInclude(input.prompt, "Snoodle");
        return Effect.succeed({ text });
      },
    });
    const run = () => service.answer(research, preview, research.lead.id);
    assert.strictEqual(yield* run(), text);
    for (text of [
      "May.",
      "May [2].",
      "May [1] [0].",
      "[1]",
      "May [1]. <tool_call>",
      "May [1] <|im_start|>",
    ])
      assert.isTrue(yield* Effect.isFailure(run()));
    assert.isTrue(
      yield* Effect.isFailure(service.answer(research, preview, job.plan.members[0]!.id)),
    );
  }),
);
