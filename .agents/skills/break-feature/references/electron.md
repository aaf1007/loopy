# Native Electron checks for Loopy

Use this guide when a failure depends on the desktop shell, window sizing,
focus, shortcuts or IPC. The fixture uses the free **Replay (dev)** provider.

## Run the built app

From the repository root, run `vp run --filter=./apps/desktop build` after
changes to the renderer, desktop shell or backend. The primary agent runs the
native check on a Mac with a graphical session.

[withDesktop](../../../../scripts/scenarios/desktop.ts) launches the checkout's
Electron build with its bundled server, a temporary OS profile, a test keychain
and a fresh Loopy home. It skips onboarding, disables paid providers, and closes
the app and removes the profile when the callback exits, including on failure.
Keep evidence outside that profile. Never point the fixture at an installed app
or a live data directory.

Adapt the callback to the feature. This example cancels a drag just before the
drop, retries it, then checks that the original draft survived.

```sh
node --input-type=module <<'JS'
import { withDesktop } from "./scripts/scenarios/desktop.ts";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = await mkdtemp(join(tmpdir(), "loopy-proof-"));
console.log("Screenshots", out);
await withDesktop(async ({ app, page, window, replay }) => {
  console.log("Electron", await app.evaluate(() => process.versions.electron));
  await window.evaluate(w => w.setBounds({ width: 1100, height: 780 }));
  const project = await replay.project("atlas");
  const chat = title => replay.thread({ project, title, messages: [title] });
  const left = await chat("Map the project");
  const right = await chat("Review the changes");
  const row = t => page.locator(`[data-sidebar-row$=":${t.threadId}"]`);
  const pane = t => page.locator(`[data-thread-pane$=":${t.threadId}"]`);
  const editor = t => pane(t).getByTestId("composer-editor");
  const capture = name => page.screenshot({ path: join(out, name + ".png"), scale: "css" });

  await row(left).press("Enter");
  await editor(left).click();
  await page.keyboard.type("Keep this draft");
  await capture("before");
  const from = await row(right).boundingBox();
  const to = await pane(left).boundingBox();
  const preview = page.locator('[data-thread-drop-preview="right"]');
  for (const action of ["cancel", "drop"]) {
    await page.mouse.move(from.x + 72, from.y + from.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(from.x + 88, from.y + from.height / 2);
      await page.mouse.move(to.x + to.width - 45, to.y + to.height / 2, { steps: 12 });
      await preview.waitFor();
      if (action === "cancel") await page.keyboard.press("Escape");
    } finally {
      await page.mouse.up();
    }
    await preview.waitFor({ state: "hidden" });
    if (action === "cancel") assert.equal(await pane(right).count(), 0);
  }
  await editor(right).waitFor();
  assert.equal(await page.locator("[data-thread-pane]").count(), 2);
  await editor(left).filter({ hasText: "Keep this draft" }).waitFor();
  await capture("after");
});
JS
```

## Verify the desktop behavior

- Use `window.evaluate` on Electron's `BrowserWindow` for real bounds, minimize,
  restore and zoom. Wait for the resulting UI or window event before checking it.
  Resize through the tightest layout and back. Check for clipped controls and
  errors during continuous pointer movement.
- Switch between the affected views, type distinct drafts, use the relevant
  keyboard shortcuts and check where focus and any sent message land. Use
  `replay.thread` with `model: "approval"` or `"question"` for pending-input states.
- For split chats, also try a nested split, a resize mid-drag, Escape, dropping
  on the composer, and switching panes during a draft's first send. See the
  [web scenario](../../../../scripts/scenarios/sidebar-thread-splits.e2e.ts) for the expected results.
- Inspect the screenshots. Report the Electron build, actions, results and any
  gaps. Renderer captures omit OS decorations. For physical title-bar dragging,
  traffic-light clicks or switching between Mac apps, use native input when
  available and report those checks separately from Electron API calls.
