/// <reference lib="dom" />
import { expect } from "e2e";
import { ORCHESTRATION_V2_WS_METHODS, ThreadId, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "A developer codes from Inbox with Bots collapsed and keeps a draft when switching layouts",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("Shop", {
      "coupons.ts": "export const coupon = (input: string) => lookup(input);\n",
    });
    await t3.project("Design");
    const original = await t3.thread({ project, title: "Earlier changes", messages: ["first"] });
    await browser.setViewport({ width: 1332, height: 830 });
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const active = () => browser.evaluate(() => location.pathname);
    const changeLayout = async (name: string) => {
      await t3.open("/settings/general");
      const layout = screen.getByRole("combobox", "Sidebar layout");
      await layout.click();
      await screen.getByRole("option", name, { exact: true }).click();
      await expect(layout).toContainText(name);
    };
    await changeLayout("Inbox");
    await t3.open(original);
    await button("Bots").click();
    await expect(button("Bots")).toHaveAttribute("aria-expanded", "false");
    await button("New thread").click();
    await screen.getByRole("option", /Shop/).click();
    const editor = browser.locator('[data-testid="composer-editor"]');
    await expect.poll(active).toContain("/draft/");
    await expect(editor).toBeVisible();
    await editor.fill("Review coupon validation");
    await expect(button("Submit message")).toBeEnabled();
    await button("Submit message").click();
    await button("Stop generation").waitFor({ timeout: 60000 });
    await app.screenshot("inbox-running");
    await expect(button("Stop generation")).not.toBeVisible({ timeout: 60000 });
    const id = (await active()).split("/").at(-1)!;
    const projection = () =>
      runPromise(
        Effect.gen(function* () {
          const rpc = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          return yield* rpc[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
            threadId: ThreadId.make(id),
          });
        }).pipe(Effect.scoped),
      );
    const before = await projection();
    expect(before.thread.bot ?? null).toBeNull();
    expect(before.thread.modelSelection?.instanceId).toBe(ProviderInstanceId.make("devReplay"));
    await editor.fill("Keep this follow-up");
    const checkout = before.thread.worktreePath ?? project;
    await runPromise(
      Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.writeFileString(
          `${checkout}/coupons.ts`,
          "export const coupon = (input: string) => lookup(input.trim());\n",
        ),
      ),
    );
    await button("Toggle right panel").click();
    await screen.getByText("Diff", { exact: true }).click();
    await button("Expand coupons.ts").click();
    await expect(button("Edit coupons.ts")).toBeVisible();
    await expect(editor).toContainText("Keep this follow-up");
    await app.screenshot("inbox-review");
    await button("Toggle right panel").click();
    await expect(button("Edit coupons.ts")).not.toBeVisible();
    await screen.getByRole("combobox", "Projects", { exact: true }).click();
    await screen.getByRole("option", /Design/).click();
    await button("New thread").click();
    await expect.poll(active).toContain("/draft/");
    await expect(editor).not.toContainText("Keep this follow-up");
    await editor.fill("Design draft");
    await app.screenshot("filtered-inbox");
    await changeLayout("Projects");
    await t3.open({ threadId: id });
    await expect(editor).toContainText("Keep this follow-up");
    await expect(button("Bots")).toHaveAttribute("aria-expanded", "false");
    await expect(browser.locator("[data-project-composer]")).toBeVisible();
    await app.screenshot("resume-projects");
    await changeLayout("Inbox");
    await t3.open({ threadId: id });
    await expect(editor).toContainText("Keep this follow-up");
    const after = await projection();
    expect(after.thread.branch).toBe(before.thread.branch);
    expect(after.thread.worktreePath).toBe(before.thread.worktreePath);
    expect(after.thread.modelSelection).toEqual(before.thread.modelSelection);
    expect(after.thread.bot ?? null).toBeNull();
    await app.screenshot("resume-inbox");
    await button("Split").click();
    await screen.getByRole("option", /Earlier changes/).click();
    const left = `[data-thread-pane$=":${id}"]`;
    const right = browser.locator(`[data-thread-pane$=":${original.threadId}"]`);
    await expect(browser.locator(left)).toHaveAttribute("data-thread-pane-active", "true");
    await expect(browser.locator(`${left} [data-testid="composer-editor"]`)).toContainText(
      "Keep this follow-up",
    );
    await expect(right).toBeVisible();
    await app.screenshot("coding-split");
    await right.getByRole("button", "Close chat pane").click();
    await expect(right).toHaveCount(0);
    await expect(editor).toContainText("Keep this follow-up");
  },
);
