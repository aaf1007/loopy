/// <reference lib="dom" />
import { expect } from "e2e";
import { ProjectId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "A Studio draft retains its approval paths and guidance through undo and navigation",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.setViewport({ width: 1440, height: 900 });
    const project = await t3.project("Studio demo");
    await t3.project("Another workspace");
    const thread = await t3.thread({ project, title: "Plan release", messages: ["first"] });
    await t3.open(thread);
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const open = async () => {
      await browser.keyboard.press("ControlOrMeta+k");
      await browser.keyboard.type("New workflow");
      await screen.getByText("New workflow", { exact: true }).tap();
      await button("Open draft").tap();
    };
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    await button("Studio demo").waitFor();
    await browser.evaluate(() => {
      const folder = Array.from(
        document.querySelectorAll(
          '[data-testid="sidebar-project-folder"] button[data-sidebar-row]',
        ),
      ).find((el) => el.textContent?.includes("Studio demo"))!;
      const rect = folder.getBoundingClientRect();
      return folder.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: rect.left + 20,
          clientY: rect.top + 10,
        }),
      );
    });
    await screen.getByText("Open workflows", { exact: true }).tap();
    await button("New workflow").tap();
    await screen.getByText("Start from scratch", { exact: true }).waitFor();
    await app.screenshot("create-workflow");
    await screen.getByText("Start from scratch", { exact: true }).tap();
    await expect(screen.getByText("Build your workflow")).toBeVisible();
    const add = async (kind: string, name: string) => {
      await button("Add node").tap();
      await button(kind).tap();
      await screen.getByRole("textbox", "Name", { exact: true }).fill(name);
    };
    const connect = async (label: string, name: string) => {
      await screen.getByRole("combobox", label).tap();
      await screen.getByRole("option", name).tap();
    };
    await add("Agent", "Draft plan");
    await add("Approval", "Review plan");
    await add("Agent", "Implement");
    await add("Agent", "Revise plan");
    await connect("Next step", "2 · Review plan");
    await add("Skill", "test-t3-app");
    await connect("Guidance", "3 · Implement");
    await button("Fit view").tap();
    await screen.getByText("Review plan", { exact: true }).tap();
    await connect("Approve", "3 · Implement");
    await connect("Revise", "4 · Revise plan");
    await button("Fit view").tap();
    const point = async (selector: string) =>
      browser.evaluate((selector) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }, selector);
    const source = '[aria-label="1 · Draft plan"]';
    const port = await point(source + ' [data-handleid="next"]');
    const destination = await point('[aria-label="2 · Review plan"] [data-handleid="in"]');
    await browser.mouse.move(port.x, port.y);
    await browser.mouse.down();
    await browser.mouse.move(port.x, port.y + 10);
    await browser.mouse.move(destination.x, destination.y);
    await browser.mouse.up();
    await screen.getByText("Draft plan", { exact: true }).tap();
    await expect(screen.getByRole("combobox", "Next step")).toContainText("2 · Review plan");
    await button("Fit view").tap();
    const before = await point(source);
    await browser.mouse.move(before.x, before.y);
    await browser.mouse.down();
    await browser.mouse.move(before.x + 10, before.y);
    await browser.mouse.move(before.x + 90, before.y);
    await browser.mouse.up();
    await expect.poll(async () => (await point(source)).x).toBeGreaterThan(before.x + 50);
    await button("Undo").tap();
    await expect.poll(async () => Math.round((await point(source)).x)).toBe(Math.round(before.x));
    await browser.emulateMedia({ colorScheme: "dark" });
    await button("Fit view").tap();
    await app.screenshot("approval-routes");
    await screen.getByText("Implement", { exact: true }).tap();
    await button("Remove").tap();
    await button("Undo").tap();
    await button("Back to workflows").tap();
    await screen.getByText("Plan release", { exact: true }).tap();
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    await open();
    await expect(screen.getByText("test-t3-app", { exact: true })).toBeVisible();
    await screen.getByText("Implement", { exact: true }).tap();
    await expect(button("Disconnect 5 · test-t3-app → 3 · Implement")).toBeVisible();
    await app.screenshot("restored");
    await expect(screen.getByText("Unsaved · This window only")).toBeVisible();
    await button("Save").tap();
    await button("Cancel").tap();
    await button("Cancel").waitFor({ state: "hidden" });
    await button("Save").tap();
    const nameField = screen.getByRole("textbox", "Workflow name");
    const submit = async (name: string) => {
      await nameField.fill(name);
      await browser.keyboard.press("Enter");
    };
    const action = async (name: string) => {
      await button("Workflow actions").tap();
      await screen.getByRole("menuitem", name).tap();
    };
    const saved = screen.getByText("Saved", { exact: true });
    await submit(" Plan and build ");
    await button("Plan and build").waitFor();
    await saved.waitFor();
    const original = new URL(await browser.url());
    expect(original.searchParams.get("workflow")).toBeTruthy();
    await action("Duplicate");
    await submit("Plan and build");
    await screen.getByText("That name is already in use in this project.").waitFor();
    await submit("Quick fix");
    await button("Quick fix").waitFor();
    const copy = new URL(await browser.url());
    expect(copy.searchParams.get("workflow")).not.toBe(original.searchParams.get("workflow"));
    await screen.getByText("Review plan", { exact: true }).tap();
    await button("Remove").tap();
    await saved.waitFor();
    await action("Rename");
    await submit("Small fix");
    await button("Small fix").waitFor();
    expect(new URL(await browser.url()).searchParams.get("workflow")).toBe(
      copy.searchParams.get("workflow"),
    );
    await app.open(original.pathname + original.search);
    await button("Plan and build").waitFor();
    await screen.getByText("Review plan", { exact: true }).waitFor();
    await button("Plan and build").tap();
    await app.screenshot("library");
    await button("Small fix").tap();
    await button("Workflow actions").waitFor();
    await action("Archive");
    await button("Archive").tap();
    await button("Cancel").waitFor({ state: "hidden" });
    await button("Archived").tap();
    await button("Restore").tap();
    await nameField.fill("Plan and build");
    await browser.keyboard.press("Enter");
    await screen.getByText("That name is already in use in this project.").waitFor();
    await submit("Small fix");
    await button("Cancel").waitFor({ state: "hidden" });
    await button("Small fix").waitFor();
    await saved.waitFor();
    await app.open(copy.pathname + copy.search);
    await button("Small fix").waitFor();
    await screen.getByText("Implement", { exact: true }).tap();
    await expect(button("Disconnect 4 · test-t3-app → 2 · Implement")).toBeVisible();
    await app.screenshot("saved");
    await browser.setViewport({ width: 728, height: 810 });
    await app.screenshot("medium");
    await browser.setViewport({ width: 390, height: 800 });
    await app.screenshot("narrow");
    await browser.setViewport({ width: 1440, height: 900 });
    const otherClient = async (name: string) => {
      const projectId = ProjectId.make(copy.searchParams.get("project")!);
      const id = copy.searchParams.get("workflow")!;
      const result = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          const remote = yield* client[WS_METHODS.studioGet]({ projectId, id });
          if (!remote) throw new Error("missing workflow");
          return yield* client[WS_METHODS.studioWrite]({
            projectId,
            id,
            revision: remote.revision,
            name,
            change: { type: "save", format: 1, graph: remote.graph },
          });
        }).pipe(Effect.scoped),
      );
      expect(result.status).toBe("saved");
    };
    await otherClient("Changed on laptop");
    const instructions = screen.getByRole("textbox", "Instructions", { exact: true });
    await instructions.fill("Preserve my draft");
    await button("Load latest").tap();
    await button("Cancel").tap();
    await button("Cancel").waitFor({ state: "hidden" });
    await button("Load latest").tap();
    await button("Discard").tap();
    await button("Changed on laptop").waitFor();
    await saved.waitFor();
    await otherClient("New on laptop");
    await instructions.fill("Recover as copy");
    await button("Save as copy").waitFor();
    await app.screenshot("conflict");
    await button("Save as copy").tap();
    await submit("Local copy");
    await button("Local copy").waitFor();
    await app.open(copy.pathname + copy.search);
    await button("New on laptop").waitFor();
    await button("New on laptop").tap();
    await button("Local copy").tap();
    await screen.getByText("Recover as copy", { exact: true }).waitFor();
    await button("Local copy").tap();
    await button("New").tap();
    await screen.getByText("Start from scratch", { exact: true }).tap();
    await add("Process", "One more draft");
    await button("Untitled").tap();
    await button("New").tap();
    await screen.getByText("Start from scratch", { exact: true }).tap();
    await button("Cancel").tap();
    await button("Cancel").waitFor({ state: "hidden" });
    await button("Open draft").tap();
    await screen.getByText("One more draft", { exact: true }).waitFor();
    await button("Untitled").tap();
    await button("New").tap();
    await screen.getByText("Start from scratch", { exact: true }).tap();
    await button("Confirm").tap();
    await screen.getByText("Build your workflow").waitFor();
    const missing = new URL(copy);
    missing.searchParams.set("workflow", "missing");
    await app.open(missing.pathname + missing.search);
    await screen.getByText("Workflow unavailable", { exact: true }).waitFor();
    await button("Plan and build").tap();
    await screen.getByText("Review plan", { exact: true }).waitFor();
  },
);
