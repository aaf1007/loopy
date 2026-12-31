import { assert, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
  type TextGeneratorConfig,
} from "@t3tools/contracts";
import {
  claudeReviewDestination,
  textGeneratorReviewDestination,
} from "@t3tools/shared/implementationReview";
import * as Effect from "effect/Effect";
import * as Recipient from "./TeamRecipient.ts";

const projectId = ProjectId.make("cart");
const instanceId = ProviderInstanceId.make("claudeAgent");
const model = { instanceId, model: "test", destination: claudeReviewDestination({}).id };
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: null,
  auth: { status: "authenticated", profileId: "original" },
  status: "ready",
  checkedAt: "2026-12-28T08:00:00.000Z",
  skills: [],
  slashCommands: [],
  models: [{ name: "Test", slug: "test", isCustom: false, capabilities: null }],
};

it.effect("requires the exact signed-in model, project permission and account", () =>
  Effect.gen(function* () {
    const check = (entry: ServerProvider, settings: ServerSettings = DEFAULT_SERVER_SETTINGS) =>
      Recipient.resolve(settings, [entry], { projectId, model });
    const original = yield* check(provider);
    assert.strictEqual(original.host, "api.anthropic.com");
    assert.notEqual(
      (yield* check({ ...provider, auth: { ...provider.auth, profileId: "other" } })).account,
      original.account,
    );
    for (const change of [
      { enabled: false },
      { auth: { status: "unknown" as const } },
      { models: [] },
      { installed: false },
      { driver: ProviderDriverKind.make("codex") },
      { auth: { status: "unauthenticated" as const } },
      { availability: "unavailable" as const },
    ]) {
      assert.strictEqual(
        (yield* Effect.flip(check({ ...provider, ...change }))).code,
        "unsupported",
      );
    }
    assert.isTrue(
      yield* Effect.isFailure(
        check(provider, {
          ...DEFAULT_SERVER_SETTINGS,
          projectSettingsOverrides: {
            [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
          },
        }),
      ),
    );
  }),
);

it.effect("never silently switches destinations or sends a key in the preview", () =>
  Effect.gen(function* () {
    const config: TextGeneratorConfig = {
      kind: "openaiCompatible",
      baseUrl: "http://127.0.0.1:8080/private",
      apiKey: "fixture-key",
      enabled: true,
    };
    const address = textGeneratorReviewDestination(config);
    const settings = (change: Partial<TextGeneratorConfig> = {}) => ({
      ...DEFAULT_SERVER_SETTINGS,
      textGenerators: { [instanceId]: { ...config, ...change } },
    });
    const from = (change: Partial<TextGeneratorConfig> = {}) =>
      Recipient.resolve(settings(change), [provider], {
        model: { ...model, destination: address.id },
        projectId: null,
      });
    const answer = yield* from();
    assert.strictEqual(answer.host, "127.0.0.1:8080");
    assert.notInclude(answer.account, "fixture-key");
    assert.notEqual(answer.account, (yield* from({ apiKey: "second" })).account);
    assert.isTrue(yield* Effect.isFailure(from({ baseUrl: config.baseUrl + "/different" })));
    assert.isTrue(yield* Effect.isFailure(from({ enabled: false })));
    assert.isTrue(
      yield* Effect.isFailure(Recipient.resolve(settings(), [provider], { model, projectId })),
    );
  }),
);
