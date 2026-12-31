import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  ClaudeSettings,
  type ModelSelection,
  ProjectId,
  ProviderInstanceId,
  type TextGeneratorConfig,
} from "@t3tools/contracts";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  claudeReviewDestination,
  textGeneratorReviewDestination,
} from "@t3tools/shared/implementationReview";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { vi } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import {
  SYNTHETIC_CLAUDE_CAPABLE_MODEL,
  SYNTHETIC_CLAUDE_MODEL_CATALOG,
  SYNTHETIC_CLAUDE_STANDARD_MODEL,
} from "../provider/ClaudeModelCatalog.testFixtures.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeClaudeTextGeneration } from "./ClaudeTextGeneration.ts";
import { makeCodexTextGeneration } from "./CodexTextGeneration.ts";
import * as TextGenerators from "./TextGenerators.ts";
import type { ImplementationReviewGenerationResult } from "@t3tools/provider-core/server/textGeneration";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";

const layerTest = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "t3code-implementation-review-generation-",
}).pipe(Layer.provideMerge(NodeServices.layer));

const REPLY: ImplementationReviewGenerationResult = {
  verdict: "findings",
  findings: [
    {
      priority: "high",
      path: "src/a.ts",
      line: 2,
      title: "Off by one",
      detail: "Loops once more.",
    },
  ],
};

const input = (modelSelection: ModelSelection, destination: string) => ({
  task: "Add a counter.",
  patch: "diff --git a/src/a.ts b/src/a.ts\n+const secretMarker = 1;\n",
  maxFindings: 20,
  modelSelection,
  destination,
});

const claudeSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: SYNTHETIC_CLAUDE_CAPABLE_MODEL,
} satisfies ModelSelection;

const claudeOutput = (options: {
  readonly answeredBy?: ReadonlyArray<string>;
  readonly tools?: ReadonlyArray<string>;
  readonly mcpServers?: ReadonlyArray<unknown>;
  readonly init?: boolean;
  readonly reply?: { readonly text: string };
}) => [
  ...(options.init === false
    ? []
    : [
        {
          type: "system",
          subtype: "init",
          tools: options.tools ?? ["StructuredOutput"],
          mcp_servers: options.mcpServers ?? [],
        },
      ]),
  ...(options.answeredBy ?? [SYNTHETIC_CLAUDE_CAPABLE_MODEL]).map((model) => ({
    type: "assistant",
    message: { model },
  })),
  { type: "result", subtype: "success", structured_output: options.reply ?? REPLY },
];

const decodeClaudeSettings = Schema.decodeEffect(ClaudeSettings);

/** Records what the CLI was given, so a test can tell what would have been shared. */
const withClaude = Effect.fn("test.withClaude")(function* (
  output: unknown,
  options: {
    readonly config?: { readonly launchArgs?: string; readonly homePath?: string };
    readonly env?: NodeJS.ProcessEnv;
    /** Claude's own user settings file. */
    readonly userSettings?: unknown;
    readonly approved?: string;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3code-review-claude-" });
  const calls = path.join(directory, "calls.jsonl");
  writeFakeCli({
    directory: path.join(directory, "bin"),
    name: "claude",
    platform: yield* HostProcess.Platform,
    source: `
      import * as NodeFS from "node:fs";
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      NodeFS.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({
        args: process.argv.slice(2),
        cwd: NodeFS.realpathSync(process.cwd()),
        cwdFiles: NodeFS.readdirSync(process.cwd()),
        stdin: Buffer.concat(chunks).toString("utf8"),
      }) + "\\n");
      process.stdout.write(${JSON.stringify(JSON.stringify(output))});
    `,
  });
  // The machine that runs this test has settings of its own.
  const configDirectory = path.join(directory, "config");
  yield* fs.makeDirectory(configDirectory);
  yield* fs.writeFileString(
    path.join(configDirectory, "settings.json"),
    JSON.stringify(options.userSettings ?? {}),
  );
  const hostEnv = yield* HostProcess.Environment;
  const delimiter = (yield* HostProcess.isWindows) ? ";" : ":";
  const generation = yield* makeClaudeTextGeneration(
    yield* decodeClaudeSettings(options.config ?? {}),
    {
      ...hostEnv,
      PATH: `${path.join(directory, "bin")}${delimiter}${hostEnv.PATH ?? ""}`,
      CLAUDE_CONFIG_DIR: configDirectory,
      ...options.env,
    },
    Effect.succeed(SYNTHETIC_CLAUDE_MODEL_CATALOG),
  );
  return {
    ask: generation.generateSideReply!({
      prompt: "What happens with both tracks hidden?",
      modelSelection: claudeSelection,
      destination: options.approved ?? claudeReviewDestination({}).id,
      projectId: ProjectId.make("cue"),
    }),
    review: generation.generateImplementationReview!(
      input(claudeSelection, options.approved ?? claudeReviewDestination({}).id),
    ),
    calls: fs.readFileString(calls).pipe(
      Effect.map((text) =>
        text
          .trim()
          .split("\n")
          .map(
            (line) =>
              JSON.parse(line) as {
                args: Array<string>;
                cwd: string;
                cwdFiles: Array<string>;
                stdin: string;
              },
          ),
      ),
      Effect.orElseSucceed(() => []),
    ),
  };
});

it.layer(layerTest)("Claude implementation reviews", (it) => {
  it.effect("run without tools, project settings or the checkout, and share only the prompt", () =>
    Effect.gen(function* () {
      const claude = yield* withClaude(claudeOutput({}));
      assert.deepEqual(yield* claude.review, REPLY);
      const [call, ...more] = yield* claude.calls;
      assert.lengthOf(more, 0);
      const args = call!.args;
      const valueOf = (flag: string) => args[args.indexOf(flag) + 1];
      assert.equal(valueOf("--tools"), "");
      assert.equal(valueOf("--setting-sources"), "user");
      assert.equal(valueOf("--permission-mode"), "dontAsk");
      assert.equal(valueOf("--model"), `${SYNTHETIC_CLAUDE_CAPABLE_MODEL}[expanded]`);
      for (const flag of [
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--no-session-persistence",
        "--verbose",
      ]) {
        assert.include(args, flag);
      }
      assert.notInclude(args, "--allowedTools");
      assert.notInclude(args, "--fallback-model");
      assert.equal(JSON.parse(valueOf("--settings")!).disableAllHooks, true);
      assert.deepEqual(call!.cwdFiles, []);
      assert.include(call!.stdin, "const secretMarker = 1;");
      assert.include(call!.stdin, "Add a counter.");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { name: "another model answered", output: { answeredBy: [SYNTHETIC_CLAUDE_STANDARD_MODEL] } },
    {
      name: "another model answered part of it",
      output: { answeredBy: [SYNTHETIC_CLAUDE_CAPABLE_MODEL, SYNTHETIC_CLAUDE_STANDARD_MODEL] },
    },
    { name: "no answering model is reported", output: { answeredBy: [] } },
    { name: "a tool was on", output: { tools: ["StructuredOutput", "Bash"] } },
    { name: "an MCP server was on", output: { mcpServers: [{ name: "files" }] } },
    { name: "the CLI does not say what was on", output: { init: false } },
  ])("fail when $name", ({ output }) =>
    Effect.gen(function* () {
      const claude = yield* withClaude(claudeOutput(output));
      const error = yield* Effect.flip(claude.review);
      assert.equal(error.operation, "generateImplementationReview");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { name: "its environment", env: { ANTHROPIC_BASE_URL: "https://gateway.test/v1" } },
    {
      name: "Claude's own settings",
      userSettings: { env: { ANTHROPIC_BASE_URL: "https://gateway.test" } },
    },
    {
      name: "a launch argument",
      config: {
        launchArgs: `--settings '{"env":{"ANTHROPIC_BASE_URL":"https://gateway.test"}}'`,
      },
    },
    { name: "a cloud provider switch", env: { CLAUDE_CODE_USE_BEDROCK: "1" } },
    {
      name: "a cloud provider switch in Claude's own settings",
      userSettings: { env: { CLAUDE_CODE_USE_VERTEX: true } },
    },
    {
      name: "an account other than the approved one",
      approved: claudeReviewDestination({ homePath: "/home/user/.claude-work" }).id,
    },
    {
      name: "a text generator's approval",
      approved: textGeneratorReviewDestination({
        kind: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
      }).id,
    },
  ])("share nothing when $name would send them elsewhere", ({ name: _, ...options }) =>
    Effect.gen(function* () {
      const claude = yield* withClaude(claudeOutput({}), options);
      const result = yield* Effect.exit(claude.review);
      assert.deepEqual(yield* claude.calls, []);
      assert.equal(result._tag, "Failure");
      assert.notInclude(JSON.stringify(result), "gateway.test");
    }).pipe(Effect.scoped),
  );

  it.effect("run when the settings name Anthropic's own address", () =>
    Effect.gen(function* () {
      const claude = yield* withClaude(claudeOutput({}), {
        env: { ANTHROPIC_BASE_URL: "https://api.anthropic.com", CLAUDE_CODE_USE_BEDROCK: "0" },
      });
      assert.deepEqual(yield* claude.review, REPLY);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a side question from the prompt alone with no tools, sessions or checkout",
    () =>
      Effect.gen(function* () {
        const answer = { text: "Both tracks stay hidden." };
        const claude = yield* withClaude(claudeOutput({ reply: answer }));
        assert.deepEqual(yield* claude.ask, answer);
        const [call] = yield* claude.calls;
        assert.deepEqual(call!.cwdFiles, []);
        assert.include(call!.args, "--no-session-persistence");
        assert.strictEqual(call!.args[call!.args.indexOf("--tools") + 1], "");
        assert.include(call!.stdin, "What happens with both tracks hidden?");
        assert.notInclude(call!.stdin, "secretMarker");
        const wrong = yield* withClaude(claudeOutput({ reply: answer }), {
          approved: "old-destination",
        });
        assert.strictEqual((yield* Effect.flip(wrong.ask)).operation, "generateSideReply");
        assert.deepEqual(yield* wrong.calls, []);
        const unsafe = yield* withClaude(claudeOutput({ reply: answer, tools: ["Bash"] }));
        assert.strictEqual((yield* Effect.flip(unsafe.ask)).operation, "generateSideReply");
      }).pipe(Effect.scoped),
  );

  it.effect("are not offered by a provider that cannot turn its tools off", () =>
    Effect.gen(function* () {
      const codex = yield* makeCodexTextGeneration({} as never);
      assert.isUndefined(codex.generateImplementationReview);
      assert.isUndefined(codex.generateSideReply);
    }).pipe(Effect.scoped),
  );
});

describe("text generator implementation reviews", () => {
  const ID = ProviderInstanceId.make("router");
  const baseUrl = "https://api.test/token-one/v1";
  const layerGenerators = (config: Partial<TextGeneratorConfig>) =>
    Layer.effect(TextGenerators.TextGenerators, TextGenerators.make).pipe(
      Layer.provide(
        ServerSettings.layerTest({
          textGenerators: {
            [ID]: {
              kind: "openaiCompatible",
              baseUrl,
              apiKey: "secret",
              ...config,
            },
          },
        }),
      ),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(Layer.mock(SecretResolver.SecretResolver)({})),
    );
  const content = JSON.stringify(REPLY);
  const reply = (kind: TextGeneratorConfig["kind"], model: string | undefined) =>
    kind === "anthropic"
      ? { model, stop_reason: "end_turn", content: [{ type: "text", text: content }] }
      : { model, choices: [{ finish_reason: "stop", message: { content } }] };

  const run = Effect.fn("test.run")(function* (
    kind: TextGeneratorConfig["kind"],
    requested: string,
    answeredBy: string | undefined,
    approved: Pick<TextGeneratorConfig, "kind" | "baseUrl"> = { kind, baseUrl },
  ) {
    const upstream = vi.fn<typeof fetch>(async () => Response.json(reply(kind, answeredBy)));
    const generators = yield* TextGenerators.TextGenerators.pipe(
      Effect.provide(layerGenerators({ kind })),
    );
    const runner = (yield* generators.runner(ID))!;
    const result = yield* TextGenerationOperations.fromRunner("TextGenerator", runner, {
      sealed: true,
    }).generateImplementationReview!(
      input({ instanceId: ID, model: requested }, textGeneratorReviewDestination(approved).id),
    ).pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.exit);
    const sent = upstream.mock.calls[0]?.[1]?.body;
    const body = (sent === undefined ? {} : JSON.parse(String(sent))) as Record<string, unknown>;
    return { result, calls: upstream.mock.calls.length, body };
  });

  it.effect.each([
    { kind: "anthropic", requested: "claude-opus-5-6", answeredBy: "claude-opus-5-6" },
    { kind: "openaiCompatible", requested: "gpt-6.2", answeredBy: "gpt-6.2-2026-11-04" },
    { kind: "openaiCompatible", requested: "openai/gpt-6.2", answeredBy: "gpt-6.2" },
  ] as const)("$kind accepts $answeredBy for $requested, once and without tools", (api) =>
    Effect.gen(function* () {
      const { result, calls, body } = yield* run(api.kind, api.requested, api.answeredBy);
      assert.equal(result._tag, "Success");
      assert.equal(calls, 1);
      assert.notProperty(body, "tools");
    }),
  );

  it.effect.each([
    { kind: "anthropic", requested: "claude-opus-5-6", answeredBy: "claude-haiku-5-5" },
    { kind: "openaiCompatible", requested: "gpt-6.2", answeredBy: "gpt-6.2-mini" },
    { kind: "openaiCompatible", requested: "openai/gpt-6.2", answeredBy: "meta/llama-5" },
    { kind: "openaiCompatible", requested: "gpt-6.2", answeredBy: undefined },
  ] as const)("$kind rejects $answeredBy for $requested", (api) =>
    Effect.gen(function* () {
      const { result, calls } = yield* run(api.kind, api.requested, api.answeredBy);
      assert.equal(result._tag, "Failure");
      assert.equal(calls, 1);
    }),
  );

  it.effect.each([
    { name: "another path on the same host", baseUrl: "https://api.test/token-two/v1" },
    { name: "another host", baseUrl: "https://other.test/token-one/v1" },
    { name: "another API", kind: "anthropic" as const },
  ])("send nothing to an address other than the approved one: $name", ({ name: _, ...approved }) =>
    Effect.gen(function* () {
      const { result, calls } = yield* run("openaiCompatible", "gpt-6.2", "gpt-6.2", {
        kind: "openaiCompatible",
        baseUrl,
        ...approved,
      });
      assert.equal(calls, 0);
      assert.equal(result._tag, "Failure");
      assert.notInclude(JSON.stringify(result), "token-");
    }),
  );

  it.effect("treat a trailing slash as the same address, as the request does", () =>
    Effect.gen(function* () {
      const { result, calls } = yield* run("openaiCompatible", "gpt-6.2", "gpt-6.2", {
        kind: "openaiCompatible",
        baseUrl: `${baseUrl}/`,
      });
      assert.equal(result._tag, "Success");
      assert.equal(calls, 1);
    }),
  );
});
