import { expect } from "e2e";
import {
  ORCHESTRATION_V2_WS_METHODS as actions,
  ProviderInstanceId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "A Lead approves two supervised Replay workers once and follows the blocked chat without losing drafts",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const project = await t3.project("Navigation");
    const main = await t3.thread({
      project,
      title: "Ship navigation",
      messages: ["Plan the release"],
    });
    const threadId = ThreadId.make(main.threadId);
    const use = <A, E>(
      call: (rpc: Effect.Success<ReturnType<typeof rpcClient>>) => Effect.Effect<A, E>,
    ) =>
      runPromise(Effect.flatMap(rpcClient(T3_HOME, app.baseUrl ?? ""), call).pipe(Effect.scoped));
    const projection = (id: ThreadId) =>
      use((rpc) => rpc[actions.getThreadProjection]({ threadId: id }));
    const lead = () =>
      use((rpc) =>
        rpc[WS_METHODS.threadLeadsSubscribe]({}).pipe(
          Stream.runHead,
          Effect.map(Option.getOrThrow),
          Effect.map((state) => state.leads.find((item) => item.threadId === threadId)),
        ),
      );
    const bot = await use((rpc) =>
      rpc[WS_METHODS.botsWrite]({
        type: "create",
        profile: {
          name: "Navigation QA",
          avatar: "Scout",
          memoryMode: "manual",
          grants: [],
          enabled: true,
          soul: "Review keyboard navigation.",
          modelSelection: { instanceId: ProviderInstanceId.make("devReplay"), model: "approval" },
        },
      }),
    );
    try {
      const button = (name: string) => screen.getByRole("button", name, { exact: true });
      const editor = browser.locator('[data-testid="composer-editor"]');
      const task = (n: number) => screen.getByRole("textbox", "Task " + n);
      const blocked = screen.getByRole("button", /Check keyboard.*Navigation QA.*Review approval/);
      await browser.setViewport({ width: 1280, height: 820 });
      await t3.open("/settings/general");
      const layout = screen.getByRole("combobox", "Sidebar layout");
      await layout.click();
      await screen.getByRole("option", "Inbox", { exact: true }).click();
      await expect(layout).toContainText("Inbox");
      await t3.open(main);
      const before = await projection(threadId);
      await editor.fill("Unsent release notes");
      await button("Thread actions for Ship navigation").click();
      await screen.getByRole("menuitem", "Promote to Lead", { exact: true }).click();
      await screen.getByRole("textbox", "Goal").fill("Ship keyboard and layout fixes");
      await button("Promote to Lead").click();
      await button("Lead").click();
      await button("Assign workers").click();
      await task(1).fill("Check keyboard navigation");
      await task(2).fill("Check layout");
      await screen.getByRole("combobox", "Bot for task 1").click();
      await screen.getByRole("option", /Navigation QA/).click();
      await button("Add third task").click();
      await expect(button("Review tasks")).toBeDisabled();
      await button("Remove third task").click();
      await button("Review tasks").press("Enter");
      await button("Edit tasks").click();
      await task(2).fill("Check layout on narrow screens");
      await button("Review tasks").click();
      await button("Approve once and start").waitFor();
      expect((await lead())?.linkedThreadIds).toHaveLength(0);
      await screen.getByText(/Navigation QA · Replay \(dev\) · Write approval/).waitFor();
      await app.screenshot("parallel-review");
      await button("Approve once and start").click();
      await blocked.waitFor({ timeout: 60000 });
      await screen
        .getByRole("button", /Check layout.*No bot.*Run complete/)
        .waitFor({ timeout: 60000 });
      const current = await lead();
      expect(current?.linkedThreadIds).toHaveLength(2);
      expect(current?.workers).toHaveLength(2);
      const paths = new Set<string>();
      for (const worker of current!.workers!) {
        const result = await projection(worker.threadId!);
        expect(result.thread.projectId).toBe(before.thread.projectId);
        expect(result.thread.runtimeMode).toBe("approval-required");
        expect(result.thread.providerInstanceId).toBe(ProviderInstanceId.make("devReplay"));
        expect(result.thread.bot?.id).toBe(
          worker.task.startsWith("Check keyboard") ? bot.id : undefined,
        );
        expect(result.thread.worktreePath).toBeTruthy();
        expect(result.thread.worktreePath).not.toBe(before.thread.worktreePath);
        expect(result.messages[0]?.text).toBe(worker.task);
        expect(result.runs[0]?.id).toBe(worker.runId!);
        paths.add(result.thread.worktreePath!);
      }
      expect(paths.size).toBe(2);
      expect((await projection(threadId)).messages).toEqual(before.messages);
      await expect(blocked).toContainText("Replay (dev) · Write approval");
      await app.screenshot("parallel-workers");
      await browser.setViewport({ width: 390, height: 844 });
      await expect(button("Edit Lead")).toHaveCount(0);
      await expect(button("More Lead actions")).toBeVisible();
      await app.screenshot("parallel-workers-narrow");
      await browser.emulateMedia({ colorScheme: "dark" });
      await browser.locator("html.dark").waitFor();
      await app.screenshot("parallel-workers-dark");
      await blocked.click();
      await button("Approve").waitFor();
      await button("Approve").click();
      await expect(button("Stop generation")).not.toBeVisible({ timeout: 60000 });
      await button("Expand composer").click();
      await editor.fill("Worker notes");
      await button("Back to Lead").click();
      await expect(editor).toContainText("Unsent release notes");
      await button("Lead").click();
      await screen.getByRole("button", /Check keyboard.*Run complete/).click();
      await expect(editor).toContainText("Worker notes");
      await button("Back to Lead").click();
      await button("Lead").click();
      await button("Stop leading").click();
      await button("Stop leading").click();
      await expect(button("Lead")).toHaveCount(0);
      expect(await lead()).toBeUndefined();
      for (const id of current!.linkedThreadIds) expect((await projection(id)).thread.id).toBe(id);
    } finally {
      await use((rpc) => rpc[WS_METHODS.botsWrite]({ type: "enable", ...bot, enabled: false }));
    }
  },
);
