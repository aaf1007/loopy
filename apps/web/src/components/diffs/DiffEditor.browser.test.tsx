import { type AuthSessionState, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { getSyntaxHighlighterPromise } from "~/lib/syntaxHighlighting";
import { render } from "../../../test/render";

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: (async () => AsyncResult.success({ revision: "saved" })) as never,
}));
// The real session atom boots the connection runtime.
vi.mock(import("~/state/session"), async (original) => {
  const actual = await original();
  const reactivity = await import("effect/reactivity");
  const signedOut = reactivity.Atom.make(reactivity.AsyncResult.initial<AuthSessionState>());
  return {
    ...actual,
    environmentSession: { ...actual.environmentSession, sessionStateAtom: () => signedOut },
    readEnvironmentScope: () => true,
  };
});

import DiffEditor from "./DiffEditor";

async function openEditor(line: number) {
  await getSyntaxHighlighterPromise("typescript");
  const lines = Array.from({ length: 200 }, (_, index) => `const value${index + 1} = 0;`);
  const name = "src/values.ts";
  const contents = (rows: ReadonlyArray<string>) => `${rows.join("\n")}\n`;
  const load = Promise.resolve({
    mode: "file" as const,
    target: {
      environmentId: EnvironmentId.make("diff-editor"),
      cwd: "/workspace",
      relativePath: name,
      revision: "opened",
    },
    original: { name, contents: contents(lines) },
    file: {
      name,
      contents: contents(lines.with(2, "const changed = 1;").with(149, "const late = 1;")),
    },
  });
  return render(
    <div style={{ display: "flex", width: 700, height: 500 }}>
      <DiffEditor
        load={load}
        split={false}
        wrap={false}
        line={line}
        toolbar={null}
        onFullFileChange={() => {}}
        onDone={() => {}}
      />
    </div>,
  );
}

it("keeps the draft, selection, undo history and scroll position between File and Diff", async () => {
  await using screen = await openEditor(1);
  const root = () => screen.container.querySelector("diffs-container")!.shadowRoot!;
  const row = (line: number) => root().querySelector<HTMLElement>(`[data-line="${line}"]`);
  const gutterMarks = () =>
    [...root().querySelectorAll<HTMLElement>("[data-change]")].map(
      (cell) => `${cell.dataset.columnNumber} ${cell.dataset.change}`,
    );
  const changedRows = () => root().querySelectorAll('[data-line-type^="change-"]').length;
  const hasFocus = () => expect(root().activeElement?.matches("[data-content]")).toBe(true);
  const show = (mode: "Diff" | "File") =>
    userEvent.click(screen.getByRole("button", { name: mode, exact: true }));

  await vi.waitFor(hasFocus);
  await userEvent.keyboard("// draft ");
  // Selects "const".
  await userEvent.keyboard("{Shift>}{ArrowRight>5/}{/Shift}");
  await vi.waitFor(() => expect(gutterMarks()).toEqual(["1 modified", "3 modified"]));
  expect(changedRows()).toBe(0);

  // Line 121 is unchanged, so Diff collapses it, and the caret on line 1 is far above it.
  const scroller = () => screen.container.querySelector(".file-preview-virtualizer")!;
  const offsetOfLine121 = () =>
    (row(121)?.getBoundingClientRect().top ?? NaN) - scroller().getBoundingClientRect().top;
  scroller().scrollTop = 120 * 20 + 8;
  await vi.waitFor(() => expect(offsetOfLine121()).toBeCloseTo(0, 0));

  await show("Diff");
  await vi.waitFor(() => {
    hasFocus();
    expect(changedRows()).toBeGreaterThan(0);
  });
  await show("File");
  await vi.waitFor(() => {
    hasFocus();
    expect(changedRows()).toBe(0);
    expect(offsetOfLine121()).toBeCloseTo(0, 0);
  });

  // A busy browser can report the caret that focusing placed only now, once the selection is back.
  document.dispatchEvent(new Event("selectionchange"));
  await userEvent.keyboard("let");
  await vi.waitFor(() => expect(row(1)?.textContent).toContain("// draft let value1 = 0;"));
  await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
  await vi.waitFor(() => expect(row(1)?.textContent).toContain("// draft const value1 = 0;"));

  // Diff fits both hunks on screen, but File has 146 lines between them.
  await show("Diff");
  const late = () => root().querySelector('[data-line="150"][data-line-type="change-addition"]')!;
  await vi.waitFor(() => expect(late()).not.toBeNull());
  await userEvent.click(late());
  await show("File");
  await vi.waitFor(() => {
    hasFocus();
    expect(changedRows()).toBe(0);
    const box = row(150)?.getBoundingClientRect();
    expect(box?.top).toBeGreaterThanOrEqual(scroller().getBoundingClientRect().top - 1);
    expect(box?.bottom).toBeLessThanOrEqual(scroller().getBoundingClientRect().bottom + 1);
  });
  await userEvent.keyboard(" // end");
  await vi.waitFor(() => expect(row(150)?.textContent).toContain("const late = 1; // end"));

  // A caret scrolled out of view stays there, and typing still goes to its line.
  await vi.waitFor(() => {
    // The editor can still be revealing the text just typed. A person's scroll stops that.
    scroller().dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }));
    scroller().scrollTop = 0;
    expect(row(150)).toBeNull();
  });
  const firstLine = row(1)?.textContent;
  await show("Diff");
  await vi.waitFor(() => {
    hasFocus();
    expect(changedRows()).toBeGreaterThan(0);
  });
  await show("File");
  await vi.waitFor(() => {
    hasFocus();
    expect(changedRows()).toBe(0);
    expect(row(1)).not.toBeNull();
  });
  expect(scroller().scrollTop).toBe(0);
  await userEvent.keyboard("!");
  await vi.waitFor(() => expect(row(150)?.textContent).toContain("const late = 1; // end!"));
  scroller().scrollTop = 0;
  await vi.waitFor(() => expect(row(1)?.textContent).toBe(firstLine));
});

it("stays where it was scrolled when the browser reports visible files late", async () => {
  const Observer = globalThis.IntersectionObserver;
  vi.stubGlobal(
    "IntersectionObserver",
    class extends Observer {
      constructor(report: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, self) => void setTimeout(() => report(entries, self), 100), options);
      }
    },
  );
  onTestFinished(() => void vi.unstubAllGlobals());
  await using screen = await openEditor(150);
  const scroller = () => screen.container.querySelector(".file-preview-virtualizer")!;
  const root = () => screen.container.querySelector("diffs-container")!.shadowRoot!;
  const row = (line: number) => root().querySelector(`[data-line="${line}"]`);
  const show = async (mode: "Diff" | "File") => {
    await userEvent.click(screen.getByRole("button", { name: mode, exact: true }));
    await vi.waitFor(() => {
      expect(root().activeElement?.matches("[data-content]")).toBe(true);
      expect(root().querySelector('[data-line-type^="change-"]') !== null).toBe(mode === "Diff");
    });
  };

  await vi.waitFor(() => expect(row(150)).not.toBeNull());
  await show("Diff");
  await show("File");
  await vi.waitFor(() => expect(row(150)).not.toBeNull());

  await vi.waitFor(() => {
    scroller().dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }));
    scroller().scrollTop = 0;
    expect(row(150)).toBeNull();
  });
  await show("Diff");
  await show("File");
  await vi.waitFor(() => expect(row(1)).not.toBeNull());
  // A wrong return to the caret can start after the rows are back.
  await userEvent.hover(screen.getByRole("button", { name: "Diff", exact: true }));
  expect(scroller().scrollTop).toBe(0);
});
