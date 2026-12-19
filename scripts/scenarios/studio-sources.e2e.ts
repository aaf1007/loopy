/// <reference lib="dom" />
import { expect } from "e2e";
import { ProjectId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "Studio links project guidance and reviews a competing file edit before saving",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const skill = ".agents/skills/test-web/SKILL.md";
    const original =
      "Run a browser scenario before release.\n\n## Evidence\n\nCapture the changed view at desktop and phone widths.\n";
    const project = await t3.project("Studio sources", {
      [skill]: original,
      ".claude/skills/review/SKILL.md": "# Review\n",
      "AGENTS.md": "# Project guidance\n",
      "apps/web/CLAUDE.md": "# Web guidance\n",
    });
    const path = project + "/" + skill;
    const read = () =>
      runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)));
    const write = (text: string) =>
      runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, text)));
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const focused = () =>
      browser.evaluate(() => {
        let node = document.activeElement;
        while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
        return node?.matches("[data-content]") ?? false;
      });
    const thread = await t3.thread({ project, title: "Review guidance", messages: ["first"] });
    await t3.open(thread);
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    await browser.keyboard.press("ControlOrMeta+k");
    await browser.keyboard.type("New workflow");
    await screen.getByText("New workflow", { exact: true }).tap();
    await screen.getByText("Start from scratch", { exact: true }).tap();
    await button("Add node").tap();
    await button("Skill").tap();
    await button("Browse project skills").tap();
    await screen.getByText(skill, { exact: true }).waitFor();
    await screen.getByText(".claude/skills/review/SKILL.md", { exact: true }).waitFor();
    await app.screenshot("project-skills");
    await screen.getByText(skill, { exact: true }).tap();
    await button("Link file").tap();
    await button("Open file").waitFor();
    await button("Save").tap();
    await screen.getByRole("textbox", "Workflow name").fill("Release");
    await browser.keyboard.press("Enter");
    await button("Release").waitFor();
    const url = new URL(await browser.url());
    expect(url.searchParams.get("workflow")).toBeTruthy();
    const saved = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        return yield* client[WS_METHODS.studioGet]({
          projectId: ProjectId.make(url.searchParams.get("project")!),
          id: url.searchParams.get("workflow")!,
        });
      }).pipe(Effect.scoped),
    );
    expect(saved?.graph.nodes[0]).toMatchObject({ sourcePath: skill, text: "", detail: "" });
    await app.open(url.pathname + url.search);
    await screen.getByText("test-web", { exact: true }).tap();
    await button("Open file").tap();
    await button("Edit file").tap();
    await expect.poll(focused).toBe(true);
    await browser.keyboard.type("Always ");
    await button("Cancel").tap();
    const discard = screen.getByRole("alertdialog", "Leave without saving?");
    await expect(discard.getByRole("button", "Cancel")).toBeFocused();
    await browser.keyboard.press("Escape");
    await button("Confirm").waitFor({ state: "hidden" });
    await button("Review changes").tap();
    await button("Save file").waitFor();
    expect(await read()).toBe(original);
    await app.screenshot("review");
    await write(
      "Run the checkout scenario before release.\n\n## Evidence\n\nRecord a short walkthrough.\n",
    );
    await button("Save file").tap();
    await button("Keep mine").waitFor();
    expect(await read()).toBe(
      "Run the checkout scenario before release.\n\n## Evidence\n\nRecord a short walkthrough.\n",
    );
    await app.screenshot("conflict");
    await write("Another edit\n");
    await button("Keep mine").tap();
    await expect
      .poll(() =>
        browser.evaluate(
          () =>
            document
              .querySelector('[role="dialog"] diffs-container')
              ?.shadowRoot?.textContent?.includes("Another edit") ?? false,
        ),
      )
      .toBe(true);
    expect(await read()).toBe("Another edit\n");
    await button("Keep mine").tap();
    await button("Edit file").waitFor();
    expect(await read()).toBe("Always " + original);
    await button("Done").tap();
    await button("Open file").tap();
    await button("Edit file").tap();
    await expect.poll(focused).toBe(true);
    await browser.keyboard.type("Discard ");
    await button("Review changes").tap();
    await write("Keep this version\n");
    await button("Save file").tap();
    await button("Reload from disk").tap();
    await button("Done").tap();
    expect(await read()).toBe("Keep this version\n");
    await button("Unlink").tap();
    await button("Browse project skills").waitFor();
    await button("Undo").tap();
    await button("Open file").waitFor();
    expect(await read()).toBe("Keep this version\n");
    await button("Add node").tap();
    await button("Instructions").tap();
    await button("Browse instruction files").tap();
    await screen.getByText("apps/web/CLAUDE.md", { exact: true }).waitFor();
    await browser.setViewport({ width: 390, height: 800 });
    await app.screenshot("instructions");
    await screen.getByText("apps/web/CLAUDE.md", { exact: true }).tap();
    await button("Link file").tap();
    await button("Open file").tap();
    await button("Edit file").waitFor();
    await app.screenshot("narrow");
    await button("Done").tap();
  },
);
