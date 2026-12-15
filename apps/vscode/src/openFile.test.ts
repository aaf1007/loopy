// @effect-diagnostics nodeBuiltinImport:off - Test real host paths and filesystem symlinks.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { resolveSnapshot, rangeLabel } from "./editorContext";
import { expect, it } from "vite-plus/test";
import { resolveFileLink } from "./openFile";

it("opens Markdown file positions only inside the matched workspace folder and checkout", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-link-"));
  try {
    const checkoutPath = await NodeFSP.realpath(dir);
    const folder = NodePath.join(checkoutPath, "docs");
    await NodeFSP.mkdir(folder);
    const file = NodePath.join(folder, "a b.md");
    await NodeFSP.writeFile(file, "hello");
    await NodeFSP.writeFile(NodePath.join(checkoutPath, "other.md"), "outside");
    await NodeFSP.symlink(checkoutPath, NodePath.join(folder, "alias"), "junction");
    const resolve = (href: string) =>
      resolveFileLink(href, { checkoutPath, matchedFolderPaths: [folder] });
    expect(await resolve("docs/a%20b.md#L12")).toEqual({ path: file, line: 12 });
    expect(await resolve(file + ":2:3")).toEqual({ path: file, line: 2, column: 3 });
    for (const href of [
      "docs/../other.md",
      "docs/alias/other.md",
      "command:workbench.action.closeWindow",
      "https://example.org/a.md",
      "//server/foo.md",
      "file://server/share/a.md",
      "docs/",
      "../outside.md",
    ]) {
      expect(await resolve(href), href).toBeNull();
    }
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

it("resolves editor files literally and prevents snapshots through an escaping symlink", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-context-"));
  try {
    const checkoutPath = await NodeFSP.realpath(dir);
    const folder = NodePath.join(checkoutPath, "docs");
    await NodeFSP.mkdir(folder);
    const checkout = { checkoutPath, matchedFolderPaths: [folder] };
    const path = NodePath.join(folder, "a #1(b).md");
    await NodeFSP.writeFile(path, "saved");
    const snapshot = { path, dirty: true, range: "L2–4", text: "unsaved" };
    const file = await resolveSnapshot(snapshot, checkout);
    expect(file).toMatchObject({ label: "docs/a #1(b).md#L2–4", dirty: true, text: "unsaved" });
    expect(await resolveFileLink(file!.href, checkout)).toEqual({ path, line: 2, endLine: 4 });
    const outside = NodePath.join(checkoutPath, "private.txt");
    await NodeFSP.writeFile(outside, "not allowed");
    const link = NodePath.join(folder, "escape.txt");
    await NodeFSP.symlink(outside, link, "file");
    expect(await resolveSnapshot({ ...snapshot, path: link }, checkout)).toBeNull();
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

it("uses inclusive line numbers when the editor selection ends before the next line", () => {
  expect(rangeLabel({ start: { line: 2 }, end: { line: 3, character: 0 } })).toBe("L3");
  expect(rangeLabel({ start: { line: 2 }, end: { line: 4, character: 0 } })).toBe("L3–4");
  expect(rangeLabel({ start: { line: 2 }, end: { line: 4, character: 1 } })).toBe("L3–5");
});

it("preserves the workspace URI for an open folder reached through an alias", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-alias-"));
  try {
    const checkoutPath = NodePath.join(dir, "checkout");
    const alias = NodePath.join(dir, "alias");
    await NodeFSP.mkdir(checkoutPath);
    await NodeFSP.symlink(checkoutPath, alias, "junction");
    await NodeFSP.writeFile(NodePath.join(checkoutPath, "demo.ts"), "saved");
    expect(
      await resolveFileLink("demo.ts#L3", { checkoutPath, matchedFolderPaths: [alias] }),
    ).toEqual({ path: NodePath.join(alias, "demo.ts"), line: 3 });
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});
