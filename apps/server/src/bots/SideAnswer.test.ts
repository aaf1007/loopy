import { assert, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  TextGenerationError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { answer } from "./SideAnswer.ts";

const projectId = ProjectId.make("cue");
const id = ProviderInstanceId.make("claudeAgent");
const task = {
  driver: ProviderDriverKind.make("claudeAgent"),
  model: "scout",
  modelSelection: { instanceId: id, model: "scout" },
  providerInstanceId: id,
  prompt: "Test hidden captions.",
  private: "private-key",
  botAssignment: {
    lead: { id: "private-lead", revision: 1 },
    automatic: true,
    projectId,
    sourceRevision: "a".repeat(40),
  },
  status: "running" as const,
  progress: "Checking frame 00:14.",
  result: null,
};
const question = "What if both tracks are hidden?";
const progress = { type: "progress", text: task.progress } as const;
const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  projectSettingsOverrides: { [projectId]: { providerInstances: { [id]: { enabled: true } } } },
};

it.effect("sends only the assignment record to the exact worker and trims the answer", () =>
  Effect.gen(function* () {
    const reply = yield* answer(
      settings,
      {
        generateSideReply: ({ modelSelection, projectId: project, prompt }) => {
          assert.deepEqual(modelSelection, task.modelSelection);
          assert.strictEqual(project, projectId);
          assert.include(prompt, task.progress);
          assert.include(prompt, question);
          assert.notInclude(prompt, "private-lead");
          assert.notInclude(prompt, "private-key");
          return Effect.succeed({ text: "  I haven't checked both yet. " });
        },
      },
      task,
      question,
    );
    assert.deepEqual(reply, { type: "answer", text: "I haven't checked both yet." });
  }),
);

it.effect("shows recorded evidence and never changes recipient or launches a turn", () =>
  Effect.gen(function* () {
    const closed = { generateSideReply: () => Effect.die("must not run") };
    const disabled = {
      ...settings,
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [id]: { enabled: false } } },
      },
    };
    const shadowed = {
      ...settings,
      textGenerators: {
        [id]: {
          enabled: true,
          kind: "anthropic" as const,
          baseUrl: "https://example.test",
          apiKey: "key",
        },
      },
    };
    for (const value of [disabled, shadowed]) {
      assert.deepEqual(yield* answer(value, closed, task, question), progress);
    }
    for (const changed of [
      { model: "different" },
      { driver: ProviderDriverKind.make("codex") },
      { modelSelection: undefined },
    ]) {
      assert.deepEqual(
        yield* answer(settings, closed, { ...task, ...changed }, question),
        progress,
      );
    }
    const unavailable = {
      generateSideReply: () =>
        Effect.fail(
          new TextGenerationError({ operation: "generateSideReply", detail: "unavailable" }),
        ),
    };
    assert.deepEqual(yield* answer(settings, unavailable, task, question), progress);
    assert.deepEqual(yield* answer(settings, {}, { ...task, result: "Verified." }, question), {
      type: "progress",
      text: "Verified.",
    });
    assert.deepEqual(yield* answer(settings, {}, { ...task, progress: "" }, question), {
      type: "unavailable",
    });
  }),
);
