import { expect } from "e2e";
import {
  ORCHESTRATION_V2_WS_METHODS as actions,
  ProviderInstanceId,
  ThreadId,
  type FixLocation,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { chromium } from "playwright-core";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

const initial = "export const total = 55;\n";
const fixed = "export const total = 50;\n";
const task = "Match the cart total to the item price";

async function screenshot() {
  const path = T3_HOME + "/cart-report.png";
  const browser = await chromium.launch({ chromiumSandbox: true, env: {} });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 144 }, offline: true });
    await page.setContent(`<style>body{font:18px system-ui;color:#141521;margin:16px}
    b{float:right}p{margin:8px 0}hr{border:0;border-top:1px solid #ccc}</style>
    <p>Desk lamp<b>$50</b></p><p>Delivery<b>Free</b></p><hr><p>Total<b>$55</b></p>`);
    await page.screenshot({ path });
  } finally {
    await browser.close();
  }
  return path;
}

const session = (url: string) => {
  const use = <A, E>(
    call: (rpc: Effect.Success<ReturnType<typeof rpcClient>>) => Effect.Effect<A, E>,
  ) => runPromise(Effect.flatMap(rpcClient(T3_HOME, url), call).pipe(Effect.scoped));
  return {
    use,
    create: (name: string, model: string) =>
      use((rpc) =>
        rpc[WS_METHODS.botsWrite]({
          type: "create",
          profile: {
            name,
            kind: model === "home" ? "bot" : "coding",
            avatar: "Scout",
            modelSelection: { instanceId: ProviderInstanceId.make("devReplay"), model },
            soul: "Review the cart.",
            memoryMode: "manual",
            grants: [],
            enabled: true,
          },
        }),
      ),
    feed: (location: FixLocation) =>
      use((rpc) =>
        rpc[WS_METHODS.repairFeed](location).pipe(
          Stream.runHead,
          Effect.map(Option.getOrThrow),
          Effect.map((items) => items[0]!.job),
        ),
      ),
  };
};

test(
  "Home reviews a screenshot, follows a supervised worker and checks the exact private copy",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const project = await t3.project("Shop", { "cart.ts": initial });
    const { use, create, feed } = session(app.baseUrl ?? "");
    const owner = await create("Atlas", "home");
    const worker = await create("Cart QA", "approval");
    const location = { kind: "home", id: owner.id } as const;
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const editor = browser.locator('[data-testid="composer-editor"]');
    const card = screen.getByRole("region", "Project repair");
    try {
      await browser.setViewport({ width: 1330, height: 915 });
      await t3.open("/");
      await button("Open Atlas Home").click();
      await button("Atlas details").waitFor();
      await editor.fill("Keep this private draft");
      await expect(editor).toContainText("Keep this private draft");
      await button("Chat tools").click();
      await screen.getByRole("menuitem", "Routine", { exact: true }).click();
      await screen.getByRole("menuitem", "Fix a project", { exact: true }).click();
      await expect(screen.getByRole("textbox", "Bug report")).toHaveValue(
        "Keep this private draft",
      );
      await screen.getByRole("textbox", "Bug report").fill(task);
      await screen.getByRole("combobox", "Target project").click();
      await screen.getByRole("option", "Shop", { exact: true }).click();
      await screen.getByRole("combobox", "Coding agent").click();
      await screen.getByRole("option", "Cart QA").click();
      await browser
        .locator('input[accept="image/png,image/jpeg,image/webp"]')
        .setInputFiles(await screenshot());
      await screen.getByRole("img", "Screenshot").waitFor();
      await screen.getByRole("checkbox", "Check a file").click();
      await screen.getByRole("textbox", "File path").fill("cart.ts");
      await screen.getByRole("textbox", "Exact text").fill("total = 50");
      await app.screenshot("report");
      await button("Review request").click();
      await expect(button("Approve once")).toBeEnabled({ timeout: 20000 });
      const pending = await feed(location);
      if (pending.phase !== "pending") throw new Error("Expected a single pending review");
      expect(pending.threadId).toBeNull();
      expect(pending.worktreePath).toBeNull();
      expect(pending.worker?.id).toBe(worker.id);
      expect(pending.before?.passed).toBe(false);
      expect(pending.screenshot?.name).toBe("screenshot.png");
      const row = button("Open Atlas Home");
      await expect(row).toContainText("Waiting for approval");
      expect(pending.modelSelection.model).toBe("approval");
      await expect(card).toContainText("Replay (dev) · Write approval");
      await app.screenshot("consent");
      await button("Approve once").click();
      await card.getByText("Waiting for you").waitFor({ timeout: 45000 });
      await expect(editor).toContainText("Keep this private draft");
      const started = await feed(location);
      if (started.phase !== "launched" || !started.threadId || !started.worktreePath)
        throw new Error("Missing worker");
      const threadId = started.threadId;
      const projection = await use((rpc) => rpc[actions.getThreadProjection]({ threadId }));
      expect(projection.thread.bot?.id).toBe(worker.id);
      expect(projection.thread.runtimeMode).toBe("approval-required");
      expect(projection.thread.worktreePath).toBe(started.worktreePath);
      expect(projection.messages[0]?.text).toBe(task);
      expect(projection.messages[0]?.attachments).toHaveLength(1);
      const path = started.worktreePath + "/cart.ts";
      expect(path).not.toBe(project + "/cart.ts");
      await expect(row).toContainText("Waiting for you");
      await app.screenshot("waiting");
      await button("Open in Code").click();
      await button("Back to Atlas").waitFor();
      await button("Approve").click();
      await button("Check file").waitFor({ timeout: 45000 });
      await button("Check file").click();
      await expect(card.getByRole("status")).toContainText("File check failed");
      await app.screenshot("worker");
      // Replay never edits the fixture. Mutate only this worker to prove the check is independent.
      await runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, fixed)),
      );
      await button("Recheck").click();
      await expect(card.getByRole("status")).toContainText("File check passed");
      await button("Back to Atlas").click();
      await expect(editor).toContainText("Keep this private draft");
      await expect(card.getByRole("status")).toContainText("File check passed");
      expect(
        await runPromise(
          Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(project + "/cart.ts")),
        ),
      ).toBe(initial);
      await expect(row).toContainText("File check passed");
      await app.screenshot("result");
      await browser.setViewport({ width: 390, height: 844 });
      await expect(button("Chat tools")).toHaveAttribute("aria-expanded", "false");
      const fix = screen.getByRole("menuitem", "Fix a project", { exact: true });
      await expect(fix).toBeHidden();
      await app.screenshot("result-narrow");
      await button("Chat tools").click();
      await screen.getByRole("menuitem", "Routine", { exact: true }).click();
      await expect(fix).toBeVisible();
      await fix.press("Escape");
      await screen.getByRole("menuitem", "Routine", { exact: true }).press("Escape");
      await button("Dismiss").click();
      await expect(card).toHaveCount(0);
    } finally {
      for (const entry of [worker, owner]) {
        await use((rpc) => rpc[WS_METHODS.botsWrite]({ type: "enable", ...entry, enabled: false }));
      }
    }
  },
);

test(
  "A Lead can review a daily check and still stop its private worker after completing the goal",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const project = await t3.project("Receipts", { "cart.ts": initial });
    const main = await t3.thread({
      project,
      title: "Ship receipts",
      messages: ["Prepare a release"],
    });
    const location = { kind: "thread", threadId: ThreadId.make(main.threadId) } as const;
    const { use, create, feed } = session(app.baseUrl ?? "");
    const worker = await create("Receipt QA", "approval");
    const watch = () =>
      use((rpc) =>
        rpc[WS_METHODS.watchProject](location).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
      );
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const tools = async (name: string) => {
      await button("Lead").click();
      await button("More Lead actions").click();
      await screen.getByRole("menuitem", name, { exact: true }).click();
    };
    try {
      await browser.setViewport({ width: 1360, height: 900 });
      await t3.open(main);
      await button("Thread actions for Ship receipts").click();
      await screen.getByRole("menuitem", "Promote to Lead", { exact: true }).click();
      await screen.getByRole("textbox", "Goal").fill("Review receipts");
      await button("Promote to Lead").click();
      await tools("Daily check");
      await expect(screen.getByRole("combobox", "Target project")).toBeDisabled();
      await screen.getByRole("checkbox", "Check a file").click();
      await screen.getByRole("textbox", "File path").fill("cart.ts");
      await screen.getByRole("textbox", "Exact text").fill("total = 50");
      await button("Review daily check").click();
      await button("Start daily check").waitFor();
      await button("Lead needs attention").waitFor();
      const approval = await watch();
      if (approval.kind !== "watch") throw new Error("Expected an inactive review");
      expect(approval.plan.state).toBe("review");
      expect(approval.plan.owner.kind).toBe("thread");
      expect(approval.plan.workspaceRoot).toBe(project);
      expect(approval.report).toBeNull();
      await app.screenshot("lead-review");
      await browser.setViewport({ width: 390, height: 844 });
      await expect(button("Decline")).toBeEnabled();
      await app.screenshot("lead-review-narrow");
      await button("Decline").click();
      await button("Review daily check").waitFor();
      expect((await watch()).kind).toBe("empty");
      await screen.getByRole("region", "Daily check").getByRole("button", "Close").click();
      await browser.setViewport({ width: 1360, height: 900 });
      await tools("Fix a project");
      await screen.getByRole("textbox", "Bug report").fill(task);
      await screen.getByRole("combobox", "Coding agent").click();
      await screen.getByRole("option", "Receipt QA").click();
      await button("Review request").click();
      await button("Approve once").click();
      await screen
        .getByRole("region", "Project repair")
        .getByText("Waiting for you")
        .waitFor({ timeout: 45000 });
      const started = await feed(location);
      if (started.phase !== "launched" || !started.threadId)
        throw new Error("Expected an approved repair");
      const threadId = started.threadId;
      await tools("Mark complete");
      await button("Reopen goal").waitFor();
      await button("Close Lead details").click();
      const restricted = screen.getByText(/This goal is complete.*You can still stop this worker/);
      await restricted.waitFor();
      await expect(screen.getByRole("region", "Project repair")).toHaveCount(0);
      expect(await feed(location)).toEqual({
        phase: "restricted",
        id: started.id,
        createdAt: started.createdAt,
      });
      await app.screenshot("lead-restricted");
      await button("Stop").click();
      await expect(restricted).toHaveCount(0);
      const result = await use((rpc) => rpc[actions.getThreadProjection]({ threadId }));
      expect(result.runs.map((run) => run.id)).toEqual([started.runId]);
      expect(["interrupted", "cancelled"]).toContain(result.runs[0]!.status);
    } finally {
      await use((rpc) => rpc[WS_METHODS.botsWrite]({ type: "enable", ...worker, enabled: false }));
    }
  },
);
