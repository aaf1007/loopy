// @effect-diagnostics nodeBuiltinImport:off -- Serve structured replies to the real text generator on loopback.
import * as NodeHttp from "node:http";
import { ProviderInstanceId, type StudioProposal } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

const empty: StudioProposal = {
  message: "",
  upsert: [],
  configure: [],
  connect: [],
  remove: [],
  disconnect: [],
};
const spec = {
  id: "spec",
  kind: "agent",
  name: "Write the spec",
  text: "Define scope and acceptance criteria.",
  detail: "Specification",
  first: "",
  second: "",
} as const;
const review = {
  ...spec,
  id: "review",
  kind: "approval",
  name: "Review spec",
  text: "Ready to implement?",
  detail: "",
} as const;
const build = {
  ...spec,
  id: "build",
  name: "Implement",
  text: "Follow the accepted specification.",
  detail: "Patch and tests",
};
const answers: StudioProposal[] = [
  {
    ...empty,
    message:
      "Review the spec before implementation. Requesting changes sends it back to the author.",
    upsert: [spec, review, build],
    configure: [{ id: "build", settings: { kind: "agent", fresh: true } }],
    connect: [
      { from: "spec", to: "review", port: "next" },
      { from: "review", to: "spec", port: "second" },
      { from: "review", to: "build", port: "first" },
    ],
  },
  {
    ...empty,
    message: "I added a final check after implementation.",
    upsert: [
      {
        ...spec,
        id: "test",
        kind: "validation",
        name: "Run tests",
        text: "vp test run",
        detail: "",
      },
    ],
    connect: [{ from: "build", to: "test", port: "next" }],
  },
  {
    ...empty,
    message: "The specification will include a test plan.",
    upsert: [{ ...spec, text: "Define scope, acceptance criteria and a test plan." }],
  },
];

test(
  "Ask Agent previews and revises a graph before applying it as one edit",
  WEB,
  async ({ t3, browser, app, screen }) => {
    const project = await t3.project("Shipping");
    const thread = await t3.thread({ project, title: "Plan a release", messages: ["first"] });
    await t3.open(thread);
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    const requests: string[] = [];
    const model = NodeHttp.createServer(async (request, response) => {
      if (request.url !== "/chat/completions") {
        response.writeHead(404).end();
        return;
      }
      let body = "";
      for await (const part of request) body += String(part);
      const answer = answers[requests.length];
      requests.push(body);
      response.writeHead(200, { "Content-Type": "application/json" }).end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }],
        }),
      );
    });
    await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
    const address = model.address();
    if (!address || typeof address === "string") throw new Error("No fixture port");
    const instanceId = ProviderInstanceId.make("studio-fixture");
    const original = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        return (yield* client["server.getSettings"]({})).textGenerationModelSelection;
      }).pipe(Effect.scoped),
    );
    try {
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          yield* client["server.updateSettings"]({
            patch: {
              textGenerators: {
                [instanceId]: {
                  kind: "openaiCompatible",
                  enabled: true,
                  baseUrl: `http://127.0.0.1:${address.port}`,
                  apiKey: "",
                },
              },
              textGenerationModelSelection: { instanceId, model: "studio" },
            },
          });
        }).pipe(Effect.scoped),
      );
      const button = (name: string) => screen.getByRole("button", name, { exact: true });
      const send = async (question: string) => {
        await screen.getByRole("textbox", "Message", { exact: true }).fill(question);
        await button("Send").tap();
      };
      await browser.keyboard.press("ControlOrMeta+k");
      await browser.keyboard.type("New workflow");
      await screen.getByText("New workflow", { exact: true }).tap();
      await screen.getByText("Start from scratch", { exact: true }).tap();
      await button("Ask Agent").tap();
      await app.screenshot("ask");
      await send("Draft a spec, ask for my approval, then implement in a separate thread.");
      await button("View original").waitFor();
      await app.screenshot("proposal");
      await button("View original").tap();
      await button("Preview").tap();
      await send("Add tests at the end.");
      await screen
        .getByText("I added a final check after implementation.", { exact: true })
        .waitFor();
      expect(requests[1]).toContain("Ready to implement?");
      expect(requests[1]).toContain('\\\"fresh\\\":true');
      expect(requests[1]).toContain("ask for my approval");
      await button("Apply changes").tap();
      await screen.getByText("Run tests", { exact: true }).waitFor();
      await app.screenshot("accepted");
      await button("Undo").tap();
      await screen.getByText("Build your workflow", { exact: true }).waitFor();
      await button("Redo").tap();
      await screen.getByText("Write the spec", { exact: true }).tap();
      await button("Ask about this node").tap();
      await send("Include a test plan here.");
      await screen
        .getByText("The specification will include a test plan.", { exact: true })
        .waitFor();
      expect(requests[2]).toContain('\\\"focus\\\":\\\"spec\\\"');
      await browser.setViewport({ width: 390, height: 800 });
      await app.screenshot("node");
      await button("Discard").tap();
      await button("Close chat").tap();
      await screen.getByText("Write the spec", { exact: true }).tap();
      await expect(screen.getByRole("textbox", "Instructions", { exact: true })).toHaveValue(
        spec.text,
      );
    } finally {
      model.close();
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          yield* client["server.updateSettings"]({
            patch: {
              textGenerators: { [instanceId]: null },
              textGenerationModelSelection: original,
            },
          });
        }).pipe(Effect.scoped),
      );
    }
  },
);
