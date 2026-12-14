// @effect-diagnostics nodeBuiltinImport:off - Local file links resolve on the VS Code extension host.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { parseMarkdownFileLink } from "@t3tools/shared/markdownLinks";
import type { MatchedCheckout } from "./threads/checkoutMatching";

function contains(folder: string, path: string) {
  const relative = NodePath.relative(folder, path);
  return (
    relative !== ".." && !relative.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(relative)
  );
}

export async function resolveFileLink(
  href: string,
  checkout: Pick<MatchedCheckout, "checkoutPath" | "matchedFolderPaths">,
) {
  const target = parseMarkdownFileLink(href);
  if (!target || /^[\\/]{2}/.test(target.path) || target.path.includes("\0")) return null;
  const { checkoutPath, matchedFolderPaths } = checkout;
  const path = NodePath.resolve(checkoutPath, target.path);
  // An open subfolder grants access only to that folder, including through symlinks.
  const roots = await Promise.all(
    matchedFolderPaths.map((folder) => NodeFSP.realpath(folder).catch(() => null)),
  );
  const realRoot = await NodeFSP.realpath(checkoutPath);
  if (
    ![checkoutPath, realRoot, ...matchedFolderPaths, ...roots].some(
      (root) => root && contains(root, path),
    )
  )
    return null;
  const realPath = await NodeFSP.realpath(path);
  if (!contains(realRoot, realPath) || !roots.some((root) => root && contains(root, realPath)))
    return null;
  if (!(await NodeFSP.stat(realPath)).isFile()) return null;
  return { ...target, path: realPath };
}
