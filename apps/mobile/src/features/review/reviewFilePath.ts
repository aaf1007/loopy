import { resolveWorkspaceFilePath, resolveWorkspaceRelativeFilePath } from "../files/filePath";

/**
 * The path the file viewer reads for a file a diff names from `root`: relative inside the thread's
 * folder, absolute outside it. A turn that changed a sibling repository names it with `../`.
 */
export function reviewFileViewerPath(input: {
  readonly cwd: string;
  readonly root: string;
  readonly path: string;
}): string {
  let root = input.root.replace(/[\\/]+$/, "");
  let path = input.path;
  while (path.startsWith("../")) {
    root = root.replace(/[\\/][^\\/]*$/, "");
    path = path.slice(3);
  }
  const absolute = resolveWorkspaceFilePath(root, path);
  return resolveWorkspaceRelativeFilePath(input.cwd, absolute) ?? absolute;
}
