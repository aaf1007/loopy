import { RegistryContext } from "@effect/atom-react";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { ensureLocalApi } from "~/localApi";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { act, render } from "../../../test/render";
import { openPreviewGuide, PREVIEW_GUIDE_EDITION, PreviewGuideHost } from "./PreviewGuideHost";

const setupComplete = { ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: "2026-12-15" };

function profile(settings: ClientSettings) {
  const previous = getClientSettings();
  __setClientSettingsForTests(settings);
  return { [Symbol.dispose]: () => __setClientSettingsForTests(previous) };
}

function guide(pathname = "/") {
  return (
    <RegistryContext.Provider value={appAtomRegistry}>
      <PreviewGuideHost pathname={pathname} />
    </RegistryContext.Provider>
  );
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const dialog = () => page.getByRole("dialog", { name: "Explore Loopy Preview" });

const heading = (name: string) => page.getByRole("heading", { name, exact: true });
const rule = () => button("Shipping rule · feat/shipping");
const tests = () => button("Boundary tests · test/shipping");

async function chooseChapter(name: string) {
  await button("Worktree threads").click();
  await page.getByRole("menuitem", { name }).click();
}

async function connect(from: string, port: string, to: string) {
  function handle(node: string, id: string) {
    return document.querySelector<HTMLElement>(
      `[data-preview-studio] [data-nodeid="${node}"][data-handleid="${id}"]`,
    )!;
  }
  await userEvent.dragAndDrop(handle(from, port), handle(to, "in"));
}

it("opens real sidebar rows in a sample, returns to the coordinator and revisits finished branches", async () => {
  using _profile = profile(setupComplete);
  using clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await using screen = await render(guide("/settings/about"));
  expect(dialog().query()).toBeNull();
  await screen.rerender(guide());
  await expect.element(dialog()).toBeVisible();
  await expect.element(heading("One task, two worktrees")).toBeVisible();
  expect(document.querySelector("video")).toBeNull();
  await button("Copy prompt").click();
  expect(clipboard).toHaveBeenCalledWith(expect.stringContaining("Don’t push or merge."));
  expect(rule().query()).toBeNull();
  await button("2 agents").click();
  await expect.element(heading("Open an agent’s thread")).toBeVisible();
  await rule().click();
  await expect.element(rule()).toHaveAttribute("aria-current", "page");
  await expect.element(page.getByText(/I updated/)).toBeVisible();
  await tests().click();
  await expect.element(page.getByRole("cell", { name: "$50.01" })).toBeVisible();
  await expect.element(heading("Return to the parent thread")).toBeVisible();
  await button("Free shipping").click();
  await expect.element(button("Editable diffs")).toBeVisible();
  await tests().click();
  await expect.element(tests()).toHaveAttribute("aria-current", "page");
  await button("Back").click();
  await expect.element(heading("Revisit a finished agent")).toBeVisible();
  await button("2 done").click();
  await expect.element(button("2 agents")).toHaveAttribute("aria-expanded", "false");
  await expect.element(rule()).not.toBeInTheDocument();
  expect(getClientSettings().previewGuideSeen).toBe(DEFAULT_CLIENT_SETTINGS.previewGuideSeen);
});

it("compares the guided edit in the diff, then lets you reopen the sample working copy", async () => {
  using _profile = profile(setupComplete);
  await using _screen = await render(guide());
  await chooseChapter("Editable diffs");
  await page.getByRole("button", { name: /Changes.*Uncommitted/ }).click();
  await button("Edit shipping.ts").click();
  await button("File").click();
  await button("Show edit").click();
  const editor = page.getByRole("textbox", { name: "shipping.ts" });
  await expect.element(editor).toBeVisible();
  await expect.poll(() => editor.element().textContent).toContain("return subtotal >= 50 ? 0 : 5;");
  await button("Diff").click();
  await expect.element(heading("Return to review")).toBeVisible();
  await button("Done").click();
  await expect.element(heading("Review the result")).toBeVisible();
  await button("Edit shipping.ts").click();
  await button("File").click();
  await expect.element(editor).toBeVisible();
  await expect.poll(() => editor.element().textContent).toContain("return subtotal >= 50 ? 0 : 5;");
  await editor.click();
  await userEvent.keyboard("{Home}// sample ");
  await button("Diff").click();
  await button("File").click();
  await expect.element(editor).toBeVisible();
  await expect.poll(() => editor.element().textContent).toContain("// sample");
});

it("keeps typed changes across chapters and discards them when the tour closes", async () => {
  using _profile = profile({ ...setupComplete, previewGuideSeen: PREVIEW_GUIDE_EDITION });
  await using _screen = await render(guide());
  await act(openPreviewGuide);
  await chooseChapter("Editable diffs");
  await button("Next").click();
  await button("Next").click();
  await button("Next").click();
  const editor = page.getByRole("textbox", { name: "shipping.ts" });
  await editor.click();
  await userEvent.keyboard("{Home}// my example ");
  await expect.element(heading("Check the saved change")).toBeVisible();
  await button("Diff").click();
  await button("Done").click();
  await button("Workflows").click();
  await expect.element(heading("Route approved plans")).toBeVisible();
  await button("Back").click();
  await button("Edit shipping.ts").click();
  await button("File").click();
  await expect.element(editor).toBeVisible();
  await expect.poll(() => editor.element().textContent).toContain("// my example");
  await button("Skip tour").click();
  await expect.element(dialog()).not.toBeInTheDocument();
  await act(openPreviewGuide);
  await chooseChapter("Editable diffs");
  await page.getByRole("button", { name: /Changes.*Uncommitted/ }).click();
  await button("Edit shipping.ts").click();
  await button("File").click();
  await expect.element(button("Show edit")).toBeVisible();
  await expect.poll(() => editor.element().textContent).toContain("if (subtotal >= 50) return 0;");
  expect(editor.element().textContent).not.toContain("// my example");
  await button("Skip tour").click();
});

it("connects Studio nodes, undoes a connection and remembers completion across remounts", async () => {
  await page.viewport(1200, 740);
  using _profile = profile(setupComplete);
  using save = vi
    .spyOn(ensureLocalApi().persistence, "setClientSettings")
    .mockResolvedValue(undefined);
  await using screen = await render(guide());
  await chooseChapter("Workflows");
  await expect.element(page.getByText("Implement", { exact: true })).toBeVisible();
  await connect("review", "first", "revise");
  await expect.element(heading("Route approved plans")).toBeVisible();
  await connect("review", "first", "implement");
  await expect.element(heading("Handle feedback")).toBeVisible();
  await connect("review", "second", "revise");
  await expect.element(heading("Loop back for review")).toBeVisible();
  await connect("revise", "next", "review");
  await expect.element(heading("Review loop complete")).toBeVisible();
  const loop = page.getByRole("img", { name: /Revise plan → 3 · Review plan/ });
  await expect.element(loop).toBeInTheDocument();
  await button("Back").click();
  await expect.element(heading("Loop back for review")).toBeVisible();
  await expect.element(loop).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("img", { name: /Review plan → 5 · Revise plan/ }))
    .toBeInTheDocument();
  await button("Next").click();
  await expect.element(loop).toBeInTheDocument();
  await button("Finish tour").click();
  await expect.element(dialog()).not.toBeInTheDocument();
  await vi.waitFor(() =>
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ previewGuideSeen: PREVIEW_GUIDE_EDITION }),
    ),
  );
  await screen.unmount();
  await using _restart = await render(guide());
  expect(dialog().query()).toBeNull();
});

it("allows a preview during setup and respects Skip when the workspace opens", async () => {
  using _profile = profile(DEFAULT_CLIENT_SETTINGS);
  using save = vi
    .spyOn(ensureLocalApi().persistence, "setClientSettings")
    .mockResolvedValue(undefined);
  await using screen = await render(guide("/welcome"));
  expect(dialog().query()).toBeNull();
  await act(openPreviewGuide);
  await button("Skip tour").click();
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const saved = save.mock.calls[0]![0];
  expect(saved.onboardingCompletedAt).toBeNull();
  expect(saved.previewGuideSeen).toBe(PREVIEW_GUIDE_EDITION);
  await screen.unmount();
  __setClientSettingsForTests({
    ...saved,
    onboardingCompletedAt: setupComplete.onboardingCompletedAt,
  });
  await using _workspace = await render(guide());
  expect(dialog().query()).toBeNull();
});

it("does not replace a running workspace tour, and replay never overwrites a newer edition", async () => {
  using _profile = profile({
    ...setupComplete,
    workspaceTour: { status: "active", step: "projects" },
  });
  using save = vi
    .spyOn(ensureLocalApi().persistence, "setClientSettings")
    .mockResolvedValue(undefined);
  await using screen = await render(guide());
  expect(dialog().query()).toBeNull();
  await screen.unmount();
  __setClientSettingsForTests({ ...setupComplete, previewGuideSeen: PREVIEW_GUIDE_EDITION + 1 });
  await using _replay = await render(guide());
  expect(dialog().query()).toBeNull();
  await act(openPreviewGuide);
  await expect.element(dialog()).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(getClientSettings().previewGuideSeen).toBe(PREVIEW_GUIDE_EDITION + 1);
  expect(save).not.toHaveBeenCalled();
});

it("allows keyboard navigation on narrow screens without touching a project", async () => {
  await page.viewport(390, 740);
  using _profile = profile({ ...setupComplete, previewGuideSeen: PREVIEW_GUIDE_EDITION - 1 });
  await using _screen = await render(guide());
  await expect.element(button("2 agents")).toBeVisible();
  await expect.element(dialog()).toHaveFocus();
  const onWorkspaceKey = vi.fn();
  window.addEventListener("keydown", onWorkspaceKey);
  try {
    await userEvent.keyboard("{Control>}k{/Control}");
    expect(onWorkspaceKey).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("keydown", onWorkspaceKey);
  }
  await button("Next").click();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(heading("Check the tests")).toBeVisible();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(heading("Open an agent’s thread")).toBeVisible();
  await expect.element(tests()).toBeInViewport();
  await expect.element(button("Skip tour")).toBeInViewport();
});
