import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  TextGenerationError,
  type ModelSelection,
  type StudioAskInput,
  type StudioGraph,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as StudioAgent from "./StudioAgent.ts";

const projectId = ProjectId.make("studio");
const project = {
  projectId,
  title: "Loopy",
  workspaceRoot: "/repo",
  defaultModelSelection: null,
  defaultThreadEnvMode: null,
  hasCustomTitle: false,
  autoPull: false,
  faviconPath: null,
  projectIcon: null,
  scripts: [],
  trackedFolders: [],
  pinnedAt: null,
  archivedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  deletedAt: null,
};
const proposal = {
  message: "Ok",
  upsert: [],
  connect: [],
  disconnect: [],
  remove: [],
  configure: [],
};
const pick = (instanceId: string, model: string) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const graph = (model?: ModelSelection): StudioGraph => ({
  nodes: [
    {
      id: "review",
      kind: "agent",
      name: "Review",
      text: "Review the change",
      detail: "",
      first: "",
      second: "",
      position: { x: 0, y: 0 },
      settings: { kind: "agent", fresh: true, ...(model ? { model } : {}) },
    },
  ],
  links: [],
});
const ask = (patch: Partial<StudioAskInput> = {}): StudioAskInput => ({
  projectId,
  graph: graph(),
  focus: null,
  history: [],
  question: "Add a test step",
  ...patch,
});

it.effect("asks the chosen model without a fallback, or else the project's model", () =>
  Effect.gen(function* () {
    type Request = Parameters<
      TextGeneration.TextGeneration["Service"]["generateStudioProposal"]
    >[0];
    const calls: Request[] = [];
    let down = false;
    const layer = StudioAgent.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.mock(ProjectStore.ProjectStoreV2)({
            get: (id) => Effect.succeed(id === projectId ? Option.some(project) : Option.none()),
          }),
          ServerSettings.layerTest({
            textGenerationModelSelection: pick("codex", "project-model"),
            providerInstances: {
              [ProviderInstanceId.make("claude_off")]: {
                driver: ProviderDriverKind.make("claudeAgent"),
                enabled: false,
              },
            },
          }),
          Layer.mock(TextGeneration.TextGeneration)({
            generateStudioProposal: (input) => {
              calls.push(input);
              return down
                ? Effect.fail(
                    new TextGenerationError({
                      operation: "generateStudioProposal",
                      detail: "Down",
                    }),
                  )
                : Effect.succeed(proposal);
            },
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const agent = yield* StudioAgent.StudioAgent;
      const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
      const chosen = pick("claudeAgent", "picked");
      assert.deepStrictEqual(yield* agent.ask(ask()), proposal);
      assert.deepStrictEqual(
        yield* agent.ask(ask({ graph: graph(chosen), modelSelection: chosen })),
        proposal,
      );
      assert.deepStrictEqual(
        calls.map((call) => [call.modelSelection, call.exact]),
        [
          [settings.textGenerationModelSelection, undefined],
          [chosen, true],
        ],
      );
      assert.strictEqual(calls[0]!.modelSelection.model, "project-model");
      // Step models belong to the editor, so the model is asked about the same workflow.
      assert.strictEqual(calls[1]!.prompt, calls[0]!.prompt);

      const message = (input: StudioAskInput) =>
        agent.ask(input).pipe(
          Effect.flip,
          Effect.map((error) => error.message),
        );
      calls.length = 0;
      assert.strictEqual(
        yield* message(ask({ modelSelection: pick("claude_off", "off") })),
        "off is unavailable. Enable its provider or choose another model.",
      );
      assert.strictEqual(
        yield* message(ask({ modelSelection: pick("removed", "gone") })),
        "gone is unavailable. Enable its provider or choose another model.",
      );
      assert.lengthOf(calls, 0);
      down = true;
      assert.strictEqual(
        yield* message(ask({ modelSelection: chosen })),
        "picked could not answer. Check its provider or choose another model.",
      );
      assert.strictEqual(
        yield* message(ask()),
        "The workflow editor could not generate a proposal.",
      );
    }).pipe(Effect.provide(layer));
  }),
);
