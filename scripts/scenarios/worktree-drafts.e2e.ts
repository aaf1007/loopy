/// <reference lib="dom" />
import { expect } from "e2e";
import { run } from "./shell.ts";
import { runPromise, test, WEB } from "./t3.ts";

test(
  "Worktree drafts keep their text, location and project view when the user changes checkouts",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.setViewport({ width: 1320, height: 840 });
    const project = await t3.project("Drafts");
    const git = (...args: string[]) => runPromise(run("git", args, { cwd: project }));
    await git("worktree", "add", "-b", "loopy/notes", "../notes");
    await git("worktree", "add", "-b", "loopy/forms", "../forms");
    const main = await t3.thread({ project, title: "Overview", messages: ["first"] });
    await t3.open(main);
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const startIn = (name: string) =>
      browser.locator('[data-sidebar-action-for][aria-label="New thread in ' + name + '"]');
    const draft = (name: string) => screen.getByRole("button", name, { exact: false });
    const composer = screen.getByRole("textbox");
    const active = () => browser.evaluate(() => location.pathname);
    // Right after the click the previous composer can still take input, so wait for the draft's
    // route and composer before typing.
    const openDraft = async (name: string) => {
      const before = await active();
      await startIn(name).click();
      await expect.poll(active).not.toBe(before);
      await expect(
        screen.getByRole("textbox", "Message New thread", { exact: true }),
      ).toBeVisible();
      return active();
    };

    // Checkouts made outside Loopy with no threads wait behind the reveal.
    const reveal = button("Show 2 more worktrees");
    await reveal.waitFor();
    await expect(startIn("loopy/notes")).toBeHidden();
    await reveal.click();
    const notes = await openDraft("loopy/notes");
    await composer.fill("Review release notes");
    await expect(composer).toContainText("Review release notes");
    const forms = await openDraft("loopy/forms");
    await expect(composer).not.toContainText("Review release notes");
    await composer.fill("Check the form errors");
    await expect(composer).toContainText("Check the form errors");
    expect(forms).not.toBe(notes);
    await app.screenshot("unsent-drafts");
    await button("Show flat thread list").click();
    await expect(startIn("loopy/forms")).toBeHidden();
    await draft("Review release notes").click();
    await expect.poll(active).toBe(notes);
    await expect(composer).toContainText("Review release notes");
    await button("Group threads by worktree").click();
    await draft("Check the form errors").click();
    await expect.poll(active).toBe(forms);
    await expect(composer).toContainText("Check the form errors");

    await openDraft("Drafts");
    await expect(composer).not.toContainText("Check the form errors");
    await composer.fill("Plan the next release");
    await expect(composer).toContainText("Plan the next release");
    await git("-C", "../notes", "branch", "-m", "loopy/docs");
    await browser.evaluate(() => {
      const folder = document.querySelector(
        '[data-testid="sidebar-project-folder"] button[data-sidebar-row]',
      )!;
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
    await screen.getByText("Refresh worktrees", { exact: true }).click();
    await expect(startIn("loopy/docs")).toBeVisible();
    await expect(startIn("loopy/notes")).toBeHidden();
    await draft("Review release notes").click();
    await expect.poll(active).toBe(notes);
    await expect(composer).toContainText("Review release notes");
    await app.screenshot("renamed-worktree");
  },
);
