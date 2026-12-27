---
name: test-t3-desktop
description: Verify Loopy in its native Electron desktop window on macOS. Use for desktop QA, window sizing, title bars, focus, shortcuts, IPC, and reproducing a web UI change in the built desktop app.
---

# Test Loopy desktop

**Use a cheap model for QA**, such as Haiku or Luna, when choosing a model for
the check. For chats inside Loopy, use the free **Replay (dev)** provider. Only
use a live provider when the behavior depends on it, and choose its cheapest
suitable model unless the user specifies one.

For Browser panel checks use [test-t3-app](../test-t3-app/SKILL.md). For iOS or
Android use [test-t3-mobile](../test-t3-mobile/SKILL.md).

## Run the built app

From the repository root, run `vp run --filter=@t3tools/desktop build` after
changes to the renderer, desktop shell or backend. The primary agent runs the
native check on a Mac with a graphical session.

[withDesktop](../../../scripts/scenarios/desktop.ts) launches the checkout's
Electron build with its bundled server, a temporary OS profile, a test keychain
and a fresh Loopy home. It skips onboarding, disables paid providers, and closes
the app and removes the profile when the callback exits, including on failure.
Keep evidence outside that profile. Never point the fixture at an installed app
or a live data directory.

Adapt the callback to the feature. This example opens two Replay chats, drags
one to the right edge and checks that the original draft survived.

```sh
node --input-type=module <<'JS'
import { withDesktop } from "./scripts/scenarios/desktop.ts";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = await mkdtemp(join(tmpdir(), "loopy-proof-"));
console.log("Screenshots", out);
await withDesktop(async ({ app, page, window, t3 }) => {
  console.log("Electron", await app.evaluate(() => process.versions.electron));
  await window.evaluate(w => w.setBounds({ width: 1100, height: 780 }));
  const project = await t3.project("atlas");
  const chat = title => t3.thread({ project, title, messages: [title] });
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
  await page.mouse.move(from.x + 72, from.y + from.height / 2);
  await page.mouse.down();
  try {
    await page.mouse.move(from.x + 88, from.y + from.height / 2);
    await page.mouse.move(to.x + to.width - 45, to.y + to.height / 2, { steps: 12 });
    await page.locator('[data-thread-drop-preview="right"]').waitFor();
  } finally {
    await page.mouse.up();
  }
  await editor(right).waitFor();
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
  `t3.thread` with `model: "approval"` or `"question"` for pending-input states.
- For split chats, also try a nested split, a resize mid-drag, Escape, dropping
  on the composer, and switching panes during a draft's first send. See the
  [web scenario](../../../scripts/scenarios/sidebar-thread-splits.e2e.ts) for the expected results.
- Inspect the screenshots. Report the Electron build, actions, results and any
  gaps. Renderer captures omit OS decorations. For physical title-bar dragging,
  traffic-light clicks or switching between Mac apps, use native input when
  available and report those checks separately from Electron API calls.
