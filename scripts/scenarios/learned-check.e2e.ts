import { expect } from "e2e";
import {
  ORCHESTRATION_V2_WS_METHODS as orchestration,
  ProviderInstanceId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

const replay = { instanceId: ProviderInstanceId.make("devReplay"), model: "multi-turn" };
const check = { path: "shipping.ts", expectation: "contains", text: "freeFrom = 50" } as const;
const note = "Ask for the shipping check whenever the free delivery threshold changes.";

test(
  "An ask-first bot saves a kept file check and reuses it only with a new repair review",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const project = await t3.project("Parcel Shop", {
      [check.path]: "export const freeFrom = 55;\n",
    });
    const use = <A, E>(
      call: (rpc: Effect.Success<ReturnType<typeof rpcClient>>) => Effect.Effect<A, E>,
    ) =>
      runPromise(Effect.flatMap(rpcClient(T3_HOME, app.baseUrl ?? ""), call).pipe(Effect.scoped));
    const create = (name: string, kind: "bot" | "coding", memoryMode: "ask" | "manual") =>
      use((rpc) =>
        rpc[WS_METHODS.botsWrite]({
          type: "create",
          profile: {
            name,
            kind,
            avatar: "Scout",
            modelSelection: replay,
            soul: "Review shipping costs.",
            memoryMode,
            grants: [],
            enabled: true,
          },
        }),
      );
    const home = await create("Dispatch", "bot", "manual");
    const worker = await create("Shipping QA", "coding", "ask");
    const previous = await create("Orders", "bot", "manual");
    const repairs = (id = home.id) =>
      use((rpc) =>
        rpc[WS_METHODS.repairFeed]({ kind: "home", id }).pipe(
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        ),
      );
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const card = screen.getByRole("region", "Project repair");
    const suggestion = card.getByRole("region", "Reusable check", { exact: true });
    const memory = screen.getByRole("region", "Reusable checks", { exact: true });
    const inUse = memory.getByText("Note in use", { exact: true });
    const file = screen.getByRole("textbox", "File path");
    const text = screen.getByRole("textbox", "Exact text");
    const checkFile = screen.getByRole("checkbox", "Check a file");
    const openReport = async (report: string) => {
      await button("Chat tools").click();
      await screen.getByRole("menuitem", "Routine", { exact: true }).click();
      await screen.getByRole("menuitem", "Fix a project", { exact: true }).click();
      await screen.getByRole("textbox", "Bug report").fill(report);
      await screen.getByRole("combobox", "Target project").click();
      await screen.getByRole("option", "Parcel Shop", { exact: true }).click();
      await screen.getByRole("combobox", "Coding agent").click();
      await screen.getByRole("option", "Shipping QA", { exact: true }).click();
    };
    const keepRepair = async (owner: typeof home, name: string, report: string) => {
      await button(`Open ${name} Home`).click();
      await button(`${name} details`).waitFor();
      await openReport(report);
      await checkFile.click();
      await file.fill(check.path);
      await text.fill(check.text);
      await button("Review request").click();
      await expect(card).toContainText("Replay (dev) · Multi turn");
      await button("Approve once").click();
      await button("Check file").waitFor({ timeout: 45_000 });
      const job = (await repairs(owner.id))[0]?.job;
      if (job?.phase !== "launched" || !job.worktreePath || !job.threadId || !job.runId)
        throw new Error("Expected a completed repair in a private worktree");
      expect(job.worker?.id).toBe(worker.id);
      expect(job.before?.passed).toBe(false);
      expect(job.workspaceRoot).toBe(project);
      expect(job.worktreePath.startsWith(T3_HOME + "/worktrees/")).toBe(true);

      // Replay leaves files untouched. Only the worker's private copy should pass.
      const path = job.worktreePath + "/" + check.path;
      await runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.writeFileString(path, "export const freeFrom = 50;\n"),
        ),
      );
      await button("Check file").click();
      await expect(card.getByRole("status")).toContainText("File check passed");
      await expect(suggestion).toHaveCount(0);
      await button("Keep locally").click();
      await expect(suggestion).toContainText("Save this check for Shipping QA?");
      await expect(suggestion).toContainText("Shipping QA · Parcel Shop");
      await expect(suggestion).toContainText(check.text);
      return job;
    };
    try {
      await browser.setViewport({ width: 1360, height: 1000 });
      await t3.open("/");
      const privateReport = "Recheck the threshold for order LX819.";
      const earlier = await keepRepair(previous, "Orders", privateReport);
      await expect(suggestion).toContainText("You kept a passing result.");
      const job = await keepRepair(
        home,
        "Dispatch",
        "Offer free delivery on orders of fifty dollars.",
      );
      await expect(suggestion).toContainText("You kept this check in separate repairs.");
      await suggestion.getByText("Test details").click();
      await expect(suggestion.getByRole("listitem")).toHaveCount(2);
      await expect(suggestion).not.toContainText(privateReport);
      const draft = suggestion.getByRole("textbox", "What the bot should remember");
      await expect(draft).toHaveValue(/shipping\.ts/);
      await draft.fill(note);
      await suggestion.scrollIntoView();
      await app.screenshot("review-kept-check");
      await button("Save check").click();
      await expect(suggestion).toContainText("Check saved for Shipping QA");
      await button("Manage checks").click();
      await expect(memory.getByText(note)).toBeVisible();
      await button("Done").click();

      await browser.reload();
      await button("Open Dispatch Home").click();
      await button("Manage checks").click();
      await expect(inUse).toBeVisible();
      await expect(memory.getByText(note)).toBeVisible();
      await memory.getByRole("button", "Check project file").click();
      await expect(memory.getByText(/Passed in the private worktree/)).toBeVisible();
      await expect(memory.getByText(/Failed in the project folder/)).toBeVisible();
      await app.screenshot("memory-check-on-original");
      const updatedNote = "Check the free delivery threshold when a shipping rule changes.";
      await memory.getByRole("button", "Edit", { exact: true }).click();
      const editor = memory.getByRole("textbox", "What the bot should remember");
      await expect(editor).toHaveValue(note);
      await editor.fill(updatedNote);
      await editor.scrollIntoView();
      await app.screenshot("edit-saved-check");
      await memory.getByRole("button", "Save", { exact: true }).click();
      const revision = memory.getByRole("listitem").filter({ hasText: updatedNote });
      const history = memory.getByText(/Forgotten and unsaved checks/);
      const expectEditedNote = async () => {
        await expect(inUse).toHaveCount(1);
        await expect(revision).toContainText("Note in use");
      };
      await expectEditedNote();
      await memory.getByRole("button", "Forget").click();
      await expect(memory.getByText(/No saved checks/)).toBeVisible();
      await expect(inUse).toHaveCount(0);
      await history.click();
      await expect(memory.getByText(note)).toBeVisible();
      await expect(memory.getByText(updatedNote)).toBeVisible();
      await revision.getByRole("button", "Restore").click();
      await expectEditedNote();
      await history.click();
      await memory.getByText("Forget project", { exact: true }).click();
      await memory.getByRole("button", "Review items").click();
      await expect(memory.getByText(/Stop Shipping QA using/)).toBeVisible();
      await browser.setViewport({ width: 390, height: 844 });
      const forgetProject = memory.getByRole("button", "Forget saved items");
      await forgetProject.scrollIntoView();
      await app.screenshot("review-forget-project");
      await forgetProject.click();
      await expect(inUse).toHaveCount(0);
      await expect(memory.getByText(/No saved checks/)).toBeVisible();
      await history.click();
      await revision.getByRole("button", "Restore").click();
      await expectEditedNote();
      await browser.setViewport({ width: 1360, height: 1000 });
      await button("Done").click();

      const { profile, shell } = await use((rpc) =>
        Effect.all({
          profile: rpc[WS_METHODS.botsGet]({ id: worker.id }),
          shell: rpc[orchestration.subscribeShell]({}).pipe(
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          ),
        }),
      );
      expect(profile.grants).toEqual([]);
      if (shell.kind !== "snapshot") throw new Error("Missing thread snapshot");
      const threads = shell.snapshot.threads.filter(
        (thread) => thread.projectId === job.projectId || thread.bot?.id === worker.id,
      );
      expect(threads.length).toBe(2);
      for (const kept of [earlier, job]) {
        const found = threads.find(({ id }) => id === kept.threadId);
        expect(found?.latestRunId).toBe(kept.runId);
        expect(found?.runtimeMode).toBe("approval-required");
      }
      expect((await repairs()).map(({ job }) => job.id)).toEqual([job.id]);

      await card.getByRole("button", "Dismiss").click();
      await expect(card).toHaveCount(0);
      await openReport("Check the delivery threshold again.");
      const picker = screen.getByRole("combobox", "Use a saved check");
      await picker.waitFor();
      await expect(checkFile).not.toBeChecked();
      await picker.click();
      await screen.getByRole("option", `${check.path} · ${check.text}`).click();
      await expect(picker).toContainText(`Saved check · ${check.path}`);
      await expect(file).toHaveValue(check.path);
      await expect(text).toHaveValue(check.text);
      await expect(screen.getByRole("combobox", "File condition")).toContainText("Must contain");
      await expect(card).toHaveCount(0);
      await picker.scrollIntoView();
      await app.screenshot("selected-saved-check");
      await button("Review request").click();
      await expect(button("Approve once")).toBeEnabled();
      const pending = (await repairs())[0]?.job;
      if (pending?.phase !== "pending") throw new Error("Expected a new approval request");
      expect(pending.check).toEqual(check);
      expect(pending.threadId).toBeNull();
      expect(pending.worktreePath).toBeNull();
      expect(pending.runId).toBeNull();
      await app.screenshot("reuse-needs-approval");
      await button("Decline").click();
      await expect(card).toHaveCount(0);
    } finally {
      for (const bot of [worker, home, previous]) {
        await use((rpc) => rpc[WS_METHODS.botsWrite]({ type: "enable", ...bot, enabled: false }));
      }
    }
  },
);
