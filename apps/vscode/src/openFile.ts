// @effect-diagnostics nodeBuiltinImport:off - Local file links resolve on the VS Code extension host.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { parseMarkdownFileLink } from "@t3tools/shared/markdownLinks";
import type { MatchedCheckout } from "./threads/checkoutMatching";

export function contains(folder: string, path: string) {
  const relative = NodePath.relative(folder, path);
  return (
    relative !== ".." && !relative.startsWith(`..${NodePath.sep}`) && !NodePath.isAbsolute(relative)
  );
}

export type WorkspaceRoots = Pick<MatchedCheckout, "checkoutPath" | "matchedFolderPaths">;

export async function resolveFileLink(href: string, checkout: WorkspaceRoots) {
  const target = parseMarkdownFileLink(href);
  if (!target || /^[\\/]{2}/.test(target.path) || target.path.includes("\0")) return null;
  const file = await resolveWorkspaceFile(
    NodePath.resolve(checkout.checkoutPath, target.path),
    checkout,
  );
  return file ? { ...target, path: file.workspacePath } : null;
}

export async function resolveWorkspaceFile(
  path: string,
  { checkoutPath, matchedFolderPaths }: WorkspaceRoots,
) {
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
  const folderIndex = roots.findIndex((root) => root !== null && contains(root, realPath));
  if (!contains(realRoot, realPath) || folderIndex < 0) return null;
  if (!(await NodeFSP.stat(realPath)).isFile()) return null;
  // Keep the URI spelling VS Code opened (for example /tmp rather than /private/tmp on macOS).
  const workspacePath = NodePath.join(
    matchedFolderPaths[folderIndex]!,
    NodePath.relative(roots[folderIndex]!, realPath),
  );
  return { root: realRoot, path: realPath, workspacePath };
}
