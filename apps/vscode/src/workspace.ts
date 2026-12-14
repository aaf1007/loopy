import type { Workspace } from "./bridge";

export function describeWorkspace(
  trusted: boolean,
  remoteName: string | undefined,
  folders: readonly { name: string; uri: { scheme: string } }[] | undefined,
): Workspace {
  if (!trusted) return { kind: "restricted" };
  if (remoteName) return { kind: "remote" };
  const first = folders?.[0];
  if (!first) return { kind: "empty" };
  if (folders.some((folder) => folder.uri.scheme !== "file")) return { kind: "virtual" };
  return { kind: "local", name: first.name };
}
