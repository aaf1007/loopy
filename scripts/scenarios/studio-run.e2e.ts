/// <reference lib="dom" />
import { expect } from "e2e";
import {
  ProjectId,
  ProviderInstanceId,
  type StudioGraph,
  type StudioStep,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { waitForStudioDialog } from "./studio-dialog.ts";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

const node = (
  kind: StudioStep["kind"],
  id: string,
  name: string,
  x: number,
  y: number,
  patch: Partial<StudioStep> = {},
): StudioStep => ({
  id,
  kind,
  name,
  text: name,
  detail: "",
  first: "",
  second: "",
  position: { x, y },
  ...patch,
});
const link = (from: string, to: string, port: StudioGraph["links"][number]["port"] = "next") => ({
  from,
  to,
  port,
});
const root: StudioGraph = {
  nodes: [
    node("trigger", "begin", "New request", 0, 0),
    node("agent", "draft", "Draft a plan", 0, 165, {
      text: "Describe the changes and a test plan.",
    }),
    node("approval", "gate", "Review the plan", 0, 330, {
      text: "Ready to implement?",
      first: "Approve",
      second: "Revise",
    }),
    node("process", "build", "Implementation", -110, 520),
    node("instructions", "guide", "Project rules", -315, 165, { sourcePath: "AGENTS.md" }),
    node("hook", "audit", "Record decisions", -315, 0, {
      text: "Reviewed",
    }),
  ],
  links: [
    link("begin", "draft"),
    link("draft", "gate"),
    link("gate", "build", "first"),
    link("gate", "draft", "second"),
    link("guide", "build", "guidance"),
  ],
};
const child: StudioGraph = {
  nodes: [
    node("condition", "platform", "Mobile requested?", 0, 0, { text: "mobile" }),
    node("agent", "mobile", "Build for mobile", -150, 180, {
      settings: { kind: "agent", fresh: true },
    }),
    node("agent", "web", "Build for web", 150, 180),
    node("validation", "verify", "Verify the result", -150, 365, {
      settings: { kind: "validation", rule: { field: "result", operator: "present", value: "" } },
    }),
  ],
  links: [
    link("platform", "mobile", "first"),
    link("platform", "web", "second"),
    link("mobile", "verify"),
    link("web", "verify"),
  ],
};

test(
  "Studio runs the pinned plan through a human revision and a nested agent",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.setViewport({ width: 1440, height: 910 });
    const project = await t3.project("Studio runs", { "AGENTS.md": "Keep changes small." });
    const thread = await t3.thread({ project, title: "Prepare release", messages: ["first"] });
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const client = () => rpcClient(T3_HOME, app.baseUrl ?? "");
    await t3.open(thread);
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    await browser.keyboard.press("ControlOrMeta+k");
    await browser.keyboard.type("New workflow");
    await screen.getByText("New workflow", { exact: true }).tap();
    await screen.getByText("Start from scratch", { exact: true }).tap();
    await button("Add node").waitFor();
    const url = new URL(await browser.url());
    const projectId = ProjectId.make(url.searchParams.get("project")!);
    const original = await runPromise(
      Effect.gen(function* () {
        const rpc = yield* client();
        const { workflowsEnabled, defaultModelSelection } = yield* rpc["server.getSettings"]({});
        return { workflowsEnabled, defaultModelSelection };
      }).pipe(Effect.scoped),
    );
    try {
      await runPromise(
        Effect.gen(function* () {
          const rpc = yield* client();
          yield* rpc["server.updateSettings"]({
            patch: {
              workflowsEnabled: true,
              defaultModelSelection: {
                instanceId: ProviderInstanceId.make("devReplay"),
                model: "multi-turn",
              },
            },
          });
          for (const [id, name, graph] of [
            ["implementation", "Implement", child],
            ["release", "Plan and deliver", root],
          ] as const) {
            const result = yield* rpc[WS_METHODS.studioWrite]({
              projectId,
              id,
              name,
              revision: 0,
              change: { type: "save", format: 2, graph },
            });
            expect(result.status).toBe("saved");
          }
        }).pipe(Effect.scoped),
      );
      url.searchParams.set("workflow", "release");
      await app.open(url.pathname + url.search);
      const select = async (label: string, option: string) => {
        await screen.getByRole("combobox", label, { exact: true }).tap();
        await screen.getByRole("option", option, { exact: true }).tap();
        await expect(screen.getByRole("combobox", label, { exact: true })).toContainText(option);
      };
      const inspect = async (ordinal: number, title: string) => {
        await screen.getByRole("group", ordinal + " · " + title, { exact: true }).tap();
        await expect(screen.getByRole("textbox", "Name", { exact: true })).toHaveValue(title);
      };
      const saved = screen.getByText("Saved", { exact: true });
      const read = (id: string) =>
        runPromise(
          Effect.gen(function* () {
            const rpc = yield* client();
            return yield* rpc[WS_METHODS.studioGet]({ projectId, id });
          }).pipe(Effect.scoped),
        );
      await inspect(1, "New request");
      await select("Start when", "Run manually");
      await inspect(6, "Record decisions");
      await select("When to run", "After a decision");
      await select("Action", "Record a note");
      await saved.waitFor();
      await app.screenshot("hook");
      await inspect(4, "Implementation");
      await select("Run process", "Implement");
      await saved.waitFor();
      await app.screenshot("process");
      await button("Open linked workflow").tap();
      await inspect(1, "Mobile requested?");
      await select("Compare", "Original request");
      await saved.waitFor();
      await app.screenshot("condition");
      const childRevision = (await read("implementation"))!.revision;
      const rootRevision = (await read("release"))!.revision;
      expect(childRevision).toBeGreaterThan(1);
      expect(rootRevision).toBeGreaterThan(1);
      await app.open(url.pathname + url.search);
      await button("Run workflow").tap();
      const dialog = screen.getByRole("dialog");
      await dialog.getByRole("textbox").fill("Add a saved search to mobile");
      await waitForStudioDialog(browser);
      await app.screenshot("start");
      await dialog.getByRole("button", "Run workflow", { exact: true }).tap();
      await button("Revise").waitFor();
      const active = new URL(await browser.url());
      const runId = active.searchParams.get("run")!;
      const detail = () =>
        runPromise(
          Effect.gen(function* () {
            const rpc = yield* client();
            return yield* rpc[WS_METHODS.workflowsGet]({ runId });
          }).pipe(Effect.scoped),
        );
      const initial = await detail();
      expect(initial.steps.filter((s) => s.kind === "agent")).toHaveLength(1);
      await app.screenshot("approval");
      await runPromise(
        Effect.gen(function* () {
          const rpc = yield* client();
          const fs = yield* FileSystem.FileSystem;
          yield* fs.writeFileString(project + "/AGENTS.md", "New instructions");
          const archived = yield* rpc[WS_METHODS.studioWrite]({
            projectId,
            id: "implementation",
            name: "Changed elsewhere",
            revision: childRevision,
            change: { type: "archive" },
          });
          expect(archived.status).toBe("saved");
        }).pipe(Effect.scoped),
      );
      await button("Add a reason").tap();
      await screen
        .getByRole("textbox", "Reason for Ready to implement?")
        .fill("Cover offline use too");
      await button("Revise").tap();
      await expect
        .poll(async () => (await detail()).steps.filter((s) => s.kind === "ask").length)
        .toBe(2);
      await app.open(active.pathname + active.search);
      await button("Approve").waitFor();
      await app.screenshot("revised");
      await button("Approve").tap();
      await expect.poll(async () => (await detail()).run.status).toBe("completed");
      const final = await detail();
      expect(final.steps.filter((s) => s.kind === "agent")).toHaveLength(3);
      expect(final.steps.filter((s) => s.result === "Reviewed")).toHaveLength(2);
      expect(final.steps.some((s) => s.name.includes("Build for mobile"))).toBe(true);
      expect(final.steps.some((s) => s.name.includes("Build for web"))).toBe(false);
      await screen.getByRole("combobox", "Workflow version").tap();
      await screen.getByRole("option", "Implement · v" + childRevision).tap();
      await screen.getByText("Verify the result", { exact: true }).waitFor();
      await app.screenshot("nested");
      await button("Back to editor").tap();
      await button("Run history").tap();
      await screen.getByRole("link", "Plan and deliver · v" + rootRevision, { exact: false }).tap();
      await button("Back to editor").waitFor();
      expect(new URL(await browser.url()).searchParams.get("run")).toBe(runId);
    } finally {
      await runPromise(
        Effect.gen(function* () {
          const rpc = yield* client();
          yield* rpc["server.updateSettings"]({ patch: original });
        }).pipe(Effect.scoped),
      );
    }
  },
);
