// @effect-diagnostics nodeBuiltinImport:off - Test real host paths and filesystem symlinks.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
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
