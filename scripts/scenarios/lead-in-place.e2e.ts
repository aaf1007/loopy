/// <reference lib="dom" />
import { expect } from "e2e";
import {
  CommandId,
  MessageId,
  ORCHESTRATION_V2_WS_METHODS as actions,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";
import { threadRuntimeSettings } from "./supervisedReplay.ts";

test(
  "Promoting an active conversation preserves its run, linked change and busy split",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const settings = await runPromise(threadRuntimeSettings);
    const use = <A, E>(
      call: (rpc: Effect.Success<ReturnType<typeof rpcClient>>) => Effect.Effect<A, E>,
    ) =>
      runPromise(Effect.flatMap(rpcClient(T3_HOME, app.baseUrl ?? ""), call).pipe(Effect.scoped));
    try {
      await runPromise(settings.supervise);
      const project = await t3.project("Shop");
      const main = await t3.thread({
        project,
        title: "Shipping plan",
        messages: ["Plan the shipment"],
      });
      const threadId = ThreadId.make(main.threadId);
      const projection = () => use((rpc) => rpc[actions.getThreadProjection]({ threadId }));
      const { thread } = await projection();
      const { projectId, worktreePath } = thread;
      const identity = ({ lastVisitedAt: _visit, opens: _opens, ...state }: typeof thread) => state;
      const pr = {
        projectId,
        repository: "test/shop",
        number: 42,
        url: "https://example.invalid/test/shop/pull/42",
      };
      await use((rpc) =>
        rpc[actions.dispatchCommand]({
          type: "thread.metadata.update",
          threadId,
          commandId: CommandId.make("bind-shipping"),
          linkedPullRequest: pr,
        }),
      );
      const other = ThreadId.make("active-peer");
      const modelSelection = {
        instanceId: ProviderInstanceId.make("devReplay"),
        model: "approval",
      };
      await use((rpc) =>
        rpc[actions.launchThread]({
          commandId: CommandId.make("start-shipping-check"),
          threadId: other,
          projectId,
          title: "Peer review",
          modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: worktreePath
            ? { type: "existing_worktree", worktreePath }
            : { type: "root" },
          initialMessage: {
            messageId: MessageId.make("peer-first"),
            text: "Check shipping",
            attachments: [],
          },
        }),
      );
      await t3.thread({ project, title: "Separate work", messages: ["Separate item"] });
      await browser.setViewport({ width: 1550, height: 950 });
      await t3.open(main);
      const pane = (id: string) => `[data-thread-pane$=":${id}"]`;
      const active = (id: string) => browser.locator(pane(id) + "[data-thread-pane-active=true]");
      const editor = browser.locator(`${pane(threadId)} [data-testid="composer-editor"]`);
      const peerApproval = browser
        .locator(pane(other))
        .getByRole("button", "Approve", { exact: true });
      const button = (name: string) => screen.getByRole("button", name, { exact: true });
      const row = `[data-sidebar-row$=":${other}"]`;
      await editor.fill("Friday notes in progress");
      const warning = screen.getByText(/Checkout in use by Peer review/);
      await warning.waitFor();
      await browser.locator(row).scrollIntoView();
      const box = (selector: string) =>
        browser.evaluate((selector) => {
          const { left, top, width, height } = document
            .querySelector(selector)!
            .getBoundingClientRect();
          return { left, top, width, height };
        }, selector);
      const source = await box(row),
        target = await box(pane(threadId));
      const x = source.left + source.width / 2,
        y = source.top + source.height / 2;
      await browser.mouse.move(x, y);
      await browser.mouse.down();
      await browser.mouse.move(x + 16, y);
      await browser.mouse.move(target.left + target.width - 45, target.top + target.height / 2);
      await browser.locator('[data-thread-drop-preview="right"]').waitFor();
      await browser.mouse.up();
      await peerApproval.waitFor();
      await editor.click();
      await active(threadId).waitFor();
      const peerEditor = browser.locator(`${pane(other)} [data-testid="composer-editor"]`);
      await peerEditor.fill("Questions about shipping");
      await editor.click();
      await active(threadId).waitFor();
      const before = await projection();
      expect(before.thread.linkedPullRequest).toEqual(pr);
      const url = await browser.url();
      const promote = async () => {
        await browser.keyboard.press("ControlOrMeta+k");
        await browser.keyboard.type("Promote to Lead");
        await screen.getByText("Promote to Lead", { exact: true }).click();
      };
      await promote();
      await button("Cancel").click();
      await promote();
      await screen.getByRole("textbox", "Goal").fill("Ship the customer fix");
      await screen.getByRole("checkbox", /Peer review/).click();
      await button("Promote to Lead").click();
      const details = button("Lead needs attention");
      await details.waitFor();
      await expect(button("Close Lead details")).toHaveCount(0);
      await expect(browser.locator("[data-thread-pane]")).toHaveCount(2);
      await active(threadId).waitFor();
      await expect(warning).toBeVisible();
      await expect(peerApproval).toBeVisible();
      expect(await browser.url()).toBe(url);
      const after = await projection();
      expect(identity(after.thread)).toEqual(identity(before.thread));
      expect(after.runs).toEqual(before.runs);
      await app.screenshot("promoted");
      await details.press("Enter");
      await screen.getByText("Ship the customer fix").waitFor();
      await expect(screen.getByRole("button", /Separate work.*Linked thread/)).toHaveCount(0);
      await browser.keyboard.press("Escape");
      await expect(button("Close Lead details")).toHaveCount(0);
      await details.click();
      await screen.getByRole("button", /Peer review.*Linked thread/).click();
      await active(other).waitFor();
      await expect(browser.locator("[data-thread-pane]")).toHaveCount(2);
      await editor.click();
      await details.click();
      await button("Stop leading").click();
      await button("Stop leading").click();
      await expect(details).toHaveCount(0);
      await expect(peerApproval).toBeVisible();
      await expect(peerEditor).toContainText("Questions about shipping");
      await peerEditor.click();
      await active(other).waitFor();
      const peerChange = { ...pr, number: 43, url: "https://example.invalid/test/shop/pull/43" };
      await use((rpc) =>
        rpc[actions.dispatchCommand]({
          type: "thread.metadata.update",
          threadId: other,
          commandId: CommandId.make("bind-peer"),
          linkedPullRequest: peerChange,
        }),
      );
      const peerProjection = () =>
        use((rpc) => rpc[actions.getThreadProjection]({ threadId: other }));
      const waiting = await peerProjection();
      expect(waiting.thread.linkedPullRequest).toEqual(peerChange);
      await promote();
      await screen.getByRole("textbox", "Goal").fill("Review shipping");
      await expect(screen.getByRole("checkbox", /Shipping plan/)).not.toBeChecked();
      await button("Promote to Lead").click();
      await screen.getByRole("button", /^Lead( needs attention)?$/).waitFor();
      await expect(peerApproval).toBeVisible();
      await expect(peerEditor).toContainText("Questions about shipping");
      const promoted = await peerProjection();
      expect(identity(promoted.thread)).toEqual(identity(waiting.thread));
      expect(promoted.runs).toEqual(waiting.runs);
      await app.screenshot("active-promotion");
      await peerApproval.click();
      await expect(peerApproval).toHaveCount(0);
      await expect(editor).toContainText("Friday notes in progress");
      await app.screenshot("resolved");
    } finally {
      await runPromise(settings.restore);
    }
  },
);
