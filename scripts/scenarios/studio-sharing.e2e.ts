/// <reference lib="dom" />
import { expect } from "e2e";
import { ProjectId, StudioBundle, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { waitForStudioDialog } from "./studio-dialog.ts";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

const decodeBundle = Schema.decodeSync(Schema.fromJsonString(StudioBundle));

test(
  "Studio templates, project defaults and portable copies",
  WEB,
  async ({ app, browser, t3, screen }) => {
    const project = await t3.project("Studio library", {
      "invalid.loopy.json": '{"format":"loopy-studio/v1","workflows":[]}',
    });
    const thread = await t3.thread({ project, title: "Publish notes", messages: ["first"] });
    const rpc = () => rpcClient(T3_HOME, app.baseUrl ?? "");
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const dialog = screen.getByRole("dialog");
    const library = button("Templates and sharing");
    const workflowName = screen.getByRole("textbox", "Workflow name");
    const original = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpc();
        const { workflowsEnabled } = yield* client["server.getSettings"]({});
        yield* client["server.updateSettings"]({ patch: { workflowsEnabled: true } });
        return { workflowsEnabled };
      }).pipe(Effect.scoped),
    );
    try {
      await browser.setViewport({ width: 1440, height: 910 });
      await t3.open(thread);
      await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
      await browser.keyboard.press("ControlOrMeta+k");
      await browser.keyboard.type("New workflow");
      await screen.getByText("New workflow", { exact: true }).tap();
      await screen.getByText("Start from scratch", { exact: true }).tap();
      await button("Add node").waitFor();
      await library.tap();
      const template = dialog.getByText("Plan and deliver", { exact: true });
      await template.waitFor();
      await waitForStudioDialog(browser);
      await app.screenshot("templates");
      await template.tap();
      await expect(workflowName).toHaveValue("Plan and deliver");
      await button("Create workflow").tap();
      await button("Run workflow").waitFor();
      const url = new URL(await browser.url());
      const projectId = ProjectId.make(url.searchParams.get("project")!);
      const first = url.searchParams.get("workflow")!;
      expect(first).toBeTruthy();
      await button("Set as project default").tap();
      const confirm = dialog.getByRole("button", "Set as project default");
      await confirm.waitFor();
      await waitForStudioDialog(browser);
      await app.screenshot("default");
      await confirm.tap();
      await button("Clear project default").waitFor();
      await app.screenshot("library");
      await library.tap();
      await button("Export workflow").tap();
      await button("Download JSON").waitFor();
      await app.screenshot("export");
      const download = await browser.waitForDownload(() => button("Download JSON").tap());
      expect(download.suggestedFilename).toBe("Plan-and-deliver.loopy.json");
      const file = await runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(download.absolutePath)),
      );
      const bundle = decodeBundle(file);
      expect(bundle.workflows).toHaveLength(1);
      expect(bundle.workflows[0]?.graph.nodes.length).toBe(4);
      expect(file).not.toContain(projectId);
      await library.tap();
      const upload = browser.locator('input[type="file"][accept*="json"]');
      await upload.setInputFiles(project + "/invalid.loopy.json");
      await expect(dialog.getByRole("alert")).toContainText(
        "Choose a valid Loopy Studio JSON file.",
      );
      await upload.setInputFiles(download.absolutePath);
      await expect(workflowName).toHaveValue("Plan and deliver");
      await button("Create workflow").tap();
      await dialog.getByRole("alert").waitFor();
      await workflowName.fill("Review a release");
      await app.screenshot("import");
      await button("Create workflow").tap();
      await dialog.waitFor({ state: "hidden" });
      await button("Set as project default").waitFor();
      const second = new URL(await browser.url()).searchParams.get("workflow")!;
      expect(second).not.toBe(first);
      const copy = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpc();
          return yield* client[WS_METHODS.studioGet]({ projectId, id: second });
        }).pipe(Effect.scoped),
      );
      expect(copy?.graph).toEqual(bundle.workflows[0]?.graph);
      expect(copy?.name).toBe("Review a release");
      await browser.setViewport({ width: 390, height: 844 });
      await expect
        .poll(() =>
          browser.evaluate(
            () =>
              Array.from(document.querySelectorAll(".react-flow__node")).filter((node) => {
                const { left, right } = node.getBoundingClientRect();
                return left >= 0 && right <= window.innerWidth;
              }).length,
          ),
        )
        .toBe(4);
      await app.screenshot("narrow");
      expect(await browser.evaluate(() => document.body.scrollWidth <= window.innerWidth)).toBe(
        true,
      );
      await browser.setViewport({ width: 1360, height: 860 });
      await t3.open(thread);
      await expect(button("Choose workflow")).toContainText("Plan and deliver");
      await app.open(url.pathname + url.search);
      await button("Clear project default").tap();
      await dialog.getByRole("button", "Clear project default").tap();
      await button("Set as project default").waitFor();
      await t3.open(thread);
      await expect(button("Choose workflow")).toContainText("Workflow");
    } finally {
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpc();
          yield* client["server.updateSettings"]({ patch: original });
        }).pipe(Effect.scoped),
      );
    }
  },
);
