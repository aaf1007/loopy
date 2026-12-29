import { expect } from "e2e";
import { prepareBriefSources } from "./briefFixtures.ts";
import { WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import { T3_HOME } from "../e2e.config.ts";
import { test, WEB, runPromise, rpcClient } from "./t3.ts";

test(
  "An app-only brief finds a conflict, keeps a private edit and detects a new reply",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const data = await runPromise(prepareBriefSources);
    try {
      await browser.setViewport({ width: 1200, height: 865 });
      await t3.open("/");
      const button = (name: string) => screen.getByRole("button", name, { exact: true });
      const refresh = async () => {
        // The editor keeps its value while a read is pending, even when the next read will fail.
        await button("Refresh").click();
        await expect(button("Refresh")).toBeEnabled();
      };
      await screen
        .getByRole("button", /^(Start|New bot)$/)
        .first()
        .waitFor();
      if (await button("Start").isVisible()) {
        await button("Start").click();
        await button("Skip tour").click();
      }
      await t3.createBotHome("Moss");
      await button("Brief me").click();
      await expect(button("Show example")).toBeVisible();
      await screen.getByRole("checkbox", /Customer support/).click();
      await screen.getByRole("checkbox", /Team calendar/).click();
      await screen.getByRole("textbox", "Time zone").fill(data.timeZone);
      await expect(screen.getByText("Add a project or try the example below.")).toHaveCount(0);
      await app.screenshot("scope");
      await button("Run once").click();
      const proposal = screen.getByText("Proposal from Maya", { exact: true });
      await browser.locator("summary").first().click();
      const editor = screen.getByRole("textbox", "Private reply");
      await expect(editor).toHaveValue(/3:30/);
      await app.screenshot("proposal");
      await editor.fill("Can we meet at 3:30 after planning?");
      await refresh();
      await expect(editor).toHaveValue("Can we meet at 3:30 after planning?");
      await button("Copy").click();
      await screen.getByText("Copied", { exact: true }).waitFor();
      await button("Keep").click();
      await screen.getByText("Kept on this host").waitFor();
      await refresh();
      await expect(editor).toHaveValue("Can we meet at 3:30 after planning?");
      await runPromise(data.write(1, "busy"));
      await screen.getByText("Sources changed. Refresh before using this brief.").waitFor();
      await refresh();
      await proposal.first().waitFor();
      await browser.locator("summary").first().click();
      await expect(editor).toHaveValue("Can we meet at 3:30 after planning?");
      await screen
        .getByText("Calendar availability changed. Check the time in your reply.")
        .waitFor();
      await expect(button("Keep")).toBeDisabled();
      await expect(button("Copy")).toBeDisabled();
      await app.screenshot("changed-calendar");
      await button("I reviewed it").click();
      await editor.fill("One more question about Thursday.");
      const remote = "Another device kept 3:30 on Thursday.";
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          const directory = yield* client[WS_METHODS.botsSubscribe]({}).pipe(
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
          const { id, revision } = directory.bots.find((bot) => bot.name === "Moss")!;
          const source = { key: "support", revision: 1 };
          const original = yield* client[WS_METHODS.botsBriefApps]({
            id,
            revision,
            sources: [source],
            timeZone: data.timeZone,
          });
          const draft = original.drafts.find((d) => d.entry === "maya")!;
          yield* client[WS_METHODS.botsBriefDraft]({
            id,
            revision,
            source,
            entry: draft.entry,
            version: draft.version,
            entryRevision: 1,
            change: { type: "keep", text: remote },
          });
        }).pipe(Effect.scoped),
      );
      await button("Keep").click();
      await screen.getByText(/Couldn’t save/).waitFor();
      await refresh();
      await screen.getByText(remote).waitFor();
      await expect(editor).toHaveValue("One more question about Thursday.");
      await expect(button("Discard")).toBeDisabled();
      await expect(button("Keep")).toBeDisabled();
      await app.screenshot("concurrent");
      await button("Use latest").click();
      await expect(editor).toHaveValue(remote);
      await editor.fill("Can we meet at 3:30 after planning?");
      await runPromise(data.write(2));
      await screen.getByText("Sources changed. Refresh before using this brief.").waitFor();
      await refresh();
      await proposal.first().waitFor();
      await browser.locator("summary").first().click();
      await expect(editor).toHaveValue("Can we meet at 3:30 after planning?");
      await expect(button("Keep")).toBeDisabled();
      await app.screenshot("review");
      await button("I reviewed it").click();
      await button("Discard").click();
      await expect(editor).toHaveCount(0);
      await button("Change sources").click();
      await button("Clear selection").click();
      await button("Use selected text or drafts").click();
      await screen.getByRole("textbox", "Selected text").fill("Would you review this document?");
      await button("Run once").click();
      await screen.getByText("Would you review this document?", { exact: true }).first().waitFor();
      await browser.locator("summary").first().click();
      await editor.fill("Keep this private edit through a refresh.");
      await refresh();
      await expect(editor).toHaveValue("Keep this private edit through a refresh.");
      await button("Change sources").click();
      await button("Run once").click();
      await browser.locator("summary").first().click();
      await expect(editor).toHaveValue("Keep this private edit through a refresh.");
      await app.screenshot("selected-text");
      await button("Close brief").click();
      await button("Cancel").click();
      await expect(editor).toHaveValue("Keep this private edit through a refresh.");
      await button("Close brief").click();
      await button("Confirm").click();
      await expect(editor).toHaveCount(0);
    } finally {
      await runPromise(data.cleanup);
    }
  },
);
