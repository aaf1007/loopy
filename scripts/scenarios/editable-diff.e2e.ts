/// <reference lib="dom" />
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { runPromise, test, WEB } from "./t3.ts";

test(
  "A diff and full file share undo history and protect external edits",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo", {
      "notes.txt": "original\n",
      "greeting.ts": 'const greeting = "hello";\n',
    });
    const thread = await t3.thread({ project, title: "Review changes", messages: ["first"] });
    const checkout = await t3.checkoutPath(thread, project);
    const path = checkout + "/notes.txt";
    const write = (text: string) =>
      runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, text)));
    const read = () =>
      runPromise(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)));
    await write("working\n");
    await t3.open(thread);
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const focused = () =>
      browser.evaluate(() => {
        let node = document.activeElement;
        while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
        return node?.matches("[data-content]") ?? false;
      });
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    await button("Toggle right panel").tap();
    await screen.getByText("Diff").tap();
    await button("Expand notes.txt").tap();
    await button("Edit notes.txt").tap();
    await expect.poll(focused).toBe(true);
    await browser.keyboard.type("new ");
    await expect.poll(read).toBe("new working\n");
    await app.screenshot("inline");
    await button("Split diff view").tap();
    await button("File").tap();
    await expect.poll(focused).toBe(true);
    await browser.keyboard.press("ControlOrMeta+z");
    await expect.poll(read).toBe("working\n");
    await app.screenshot("full-file");
    await expect(button("Split diff view")).not.toBeVisible();
    await button("Diff").last().tap();
    await expect(button("Split diff view")).toBeVisible();
    await expect.poll(focused).toBe(true);
    await write("agent update\n");
    await browser.keyboard.type("mine ");
    await button("Compare changes").tap();
    await button("Keep mine").waitFor();
    await app.screenshot("conflict");
    expect(await read()).toBe("agent update\n");
    await button("Keep mine").tap();
    await expect.poll(read).toBe("mine working\n");
    await button("Done").tap();
    await button("Edit notes.txt").waitFor();
    await expect
      .poll(() =>
        browser.evaluate(() => {
          for (const host of document.querySelectorAll("diffs-container")) {
            const row = host.shadowRoot?.querySelector(
              '[data-line-type="change-addition"][data-line]',
            );
            if (!row?.textContent?.includes("mine working")) continue;
            row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, composed: true }));
            return true;
          }
          return false;
        }),
      )
      .toBe(true);
    await expect.poll(focused).toBe(true);
    await app.screenshot("split");
    await write("second update\n");
    await browser.keyboard.type("local");
    await browser.keyboard.press("Escape");
    await button("Compare changes").tap();
    await button("Reload from disk").tap();
    expect(await read()).toBe("second update\n");
    await expect
      .poll(() =>
        browser.evaluate(() =>
          Array.from(document.querySelectorAll("diffs-container")).some((host) =>
            host.shadowRoot
              ?.querySelector('[data-line-type="change-addition"][data-line]')
              ?.textContent?.includes("second update"),
          ),
        ),
      )
      .toBe(true);
    await button("Edit notes.txt").tap();
    await expect.poll(focused).toBe(true);
    await button("File").tap();
    await expect.poll(focused).toBe(true);
    await browser.keyboard.press("ControlOrMeta+a");
    await browser.keyboard.type("original");
    await browser.keyboard.press("Enter");
    await expect.poll(read).toBe("original\n");
    await button("Diff").last().tap();
    await expect.poll(focused).toBe(true);
    await app.screenshot("all-changes-undone");
    await browser.keyboard.press("Escape");
    await button("Done").waitFor({ state: "hidden" });

    await screen.getByText("No net changes in this selection.").waitFor();
    await app.screenshot("clean-workspace");
    await button("Open file").last().tap();
    await screen.getByPlaceholder("Search files…").fill("greet");
    const greeting = screen.getByRole("option", "greeting.ts", { exact: false });
    await greeting.waitFor();
    await app.screenshot("pick-file");
    await greeting.tap();
    await expect.poll(focused).toBe(true);
    await app.screenshot("clean-file");
    await browser.keyboard.type("export ");
    await button("Diff").last().tap();
    await expect.poll(focused).toBe(true);
    await button("Done").tap();
    await button("Edit greeting.ts").waitFor();
    const contents = await runPromise(
      Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(checkout + "/greeting.ts")),
    );
    expect(contents).toBe('export const greeting = "hello";\n');
    await app.screenshot("new-change");
    await button("Open file").tap();
    await screen.getByPlaceholder("Search files…").fill("greeting.ts");
    await greeting.tap();
    await expect.poll(focused).toBe(true);
    await button("Diff").last().tap();
    await expect.poll(focused).toBe(true);
    await expect
      .poll(() =>
        browser.evaluate(() =>
          Array.from(document.querySelectorAll("diffs-container")).some(
            (host) =>
              host.getClientRects().length > 0 &&
              host.shadowRoot
                ?.querySelector('[data-line-type="change-deletion"][data-line]')
                ?.textContent?.includes('const greeting = "hello";'),
          ),
        ),
      )
      .toBe(true);
    await app.screenshot("reopened-change");
    await button("Done").tap();
  },
);
