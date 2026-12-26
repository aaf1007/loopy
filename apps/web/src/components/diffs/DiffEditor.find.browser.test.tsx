import { type AuthSessionState, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { getSyntaxHighlighterPromise } from "~/lib/syntaxHighlighting";
import { act, render } from "../../../test/render";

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

/** Drafts outlive a test, so each one edits its own file. */
async function openEditor(name: string) {
  await getSyntaxHighlighterPromise("typescript");
  const contents = "const first = 0;\nlet total = 0;\nlet total2 = 0;\n";
  const onDone = vi.fn();
  const load = Promise.resolve({
    mode: "file" as const,
    target: {
      environmentId: EnvironmentId.make("diff-editor-find"),
      cwd: "/workspace",
      relativePath: name,
      revision: "opened",
    },
    original: { name, contents: contents.replace("first", "changed") },
    file: { name, contents },
  });
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(
    await render(
      <div style={{ display: "flex", width: 700, height: 400 }}>
        <DiffEditor
          toolbar={null}
          onFullFileChange={() => {}}
          load={load}
          split={false}
          wrap={false}
          line={1}
          onDone={onDone}
        />
      </div>,
    ),
  );
  const root = () => screen.container.querySelector("diffs-container")!.shadowRoot!;
  const panel = () => root().querySelector("[data-search-panel]")?.shadowRoot;
  const editor = {
    screen,
    onDone,
    panel,
    line: (line: number) => root().querySelector(`[data-line="${line}"]`)?.textContent?.trimEnd(),
    control: (selector: string) => panel()!.querySelector<HTMLElement>(selector)!,
    hasFocus: () => expect(root().activeElement?.matches("[data-content]")).toBe(true),
    async find(query: string, replacement?: string) {
      await userEvent.keyboard(
        replacement === undefined
          ? "{ControlOrMeta>}f{/ControlOrMeta}"
          : "{ControlOrMeta>}{Alt>}f{/Alt}{/ControlOrMeta}",
      );
      await vi.waitFor(() => expect(panel()?.activeElement?.matches("[data-search]")).toBe(true));
      await userEvent.keyboard(query);
      if (replacement === undefined) return;
      await userEvent.click(editor.control("input[data-replace]"));
      await userEvent.keyboard(replacement);
    },
  };
  await vi.waitFor(editor.hasFocus);
  stack.move();
  return Object.assign(screen, editor);
}

it.each([
  ["Escape in the search field", "input[data-search]", "{Escape}"],
  ["Escape in the replace field", "input[data-replace]", "{Escape}"],
  ["Escape on a panel button", "[data-search-toggles] button", "{Escape}"],
  ["the close button", "[data-search-close]", "{Enter}"],
])("%s closes Find and puts typing back in the code", async (name, target, key) => {
  await using editor = await openEditor(`src/${name}.ts`);
  await editor.find("let total = 0", "let total = 1");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(editor.line(2)).toBe("let total = 1;"));

  editor.control(target).focus();
  await userEvent.keyboard(key);
  await vi.waitFor(() => {
    expect(editor.panel()).toBeUndefined();
    editor.hasFocus();
  });
  expect(editor.onDone).not.toHaveBeenCalled();

  await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
  await vi.waitFor(() => expect(editor.line(2)).toBe("let total = 0;"));
});

it("selects the current match when Find closes, and a second Escape closes the file", async () => {
  await using editor = await openEditor("src/match.ts");
  await editor.find("total");
  await userEvent.keyboard("{Enter}");
  await userEvent.click(editor.control("[data-search-close]"));
  await vi.waitFor(editor.hasFocus);
  await userEvent.keyboard("sum");
  await vi.waitFor(() => expect(editor.line(3)).toBe("let sum2 = 0;"));
  expect(editor.line(2)).toBe("let total = 0;");

  await editor.find("first");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(editor.hasFocus);
  const code = editor.container.querySelector("diffs-container")!.shadowRoot!.activeElement!;
  for (const stray of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }]) {
    await act(() =>
      code.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          ...stray,
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      ),
    );
    editor.hasFocus();
    expect(editor.onDone, JSON.stringify(stray)).not.toHaveBeenCalled();
  }
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(editor.onDone).toHaveBeenCalled());
});

it("keeps Find open when Escape ends an input method's composition", async () => {
  await using editor = await openEditor("src/composition.ts");
  await editor.find("to");
  await cdp().send("Input.imeSetComposition", { text: "た", selectionStart: 1, selectionEnd: 1 });
  await userEvent.keyboard("{Escape}");
  expect(editor.panel()?.activeElement?.matches("[data-search]")).toBe(true);
});
