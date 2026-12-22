import { EnvironmentId, type ProjectReadFileResult } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { getSyntaxHighlighterPromise } from "~/lib/syntaxHighlighting";
import { render } from "../../../test/render";

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("~/state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  const draft = Atom.make(null);
  return { projectEnvironment: { optimisticFile: () => draft } };
});

import StudioSourceFile from "./StudioSourceFile";

it.each(["Escape", "the close button"])("%s closes Find, not the file's dialog", async (how) => {
  await getSyntaxHighlighterPromise("markdown");
  const contents = "Plan first.\n";
  const file: ProjectReadFileResult = {
    relativePath: "AGENTS.md",
    contents,
    byteLength: contents.length,
    truncated: false,
    revision: "opened",
  };
  const load = Promise.resolve(file);
  const close = vi.fn();
  await using _screen = await render(
    <StudioSourceFile
      target={{
        environmentId: EnvironmentId.make("studio-find"),
        cwd: "/workspace",
        destination: "Project",
        live: true,
        supported: true,
      }}
      path={file.relativePath}
      load={load}
      close={close}
      retry={() => {}}
      link={null}
      canRead
      readOnly={false}
    />,
  );
  const code = () =>
    page.getByRole("dialog").element().querySelector("diffs-container")!.shadowRoot!;
  const panel = () => code().querySelector("[data-search-panel]")?.shadowRoot;
  const typesInCode = () => expect(code().activeElement?.matches("[data-content]")).toBe(true);
  await page.getByRole("button", { name: "Edit file" }).click();
  await vi.waitFor(typesInCode);
  await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
  await vi.waitFor(() => expect(panel()?.activeElement?.matches("[data-search]")).toBe(true));
  await userEvent.keyboard("first");

  if (how === "Escape") await userEvent.keyboard("{Escape}");
  else await userEvent.click(panel()!.querySelector("[data-search-close]")!);
  await vi.waitFor(() => {
    expect(panel()).toBeUndefined();
    typesInCode();
  });
  await userEvent.keyboard("again");
  await vi.waitFor(() => expect(code().textContent).toContain("Plan again."));
  expect(close).not.toHaveBeenCalled();
});
