import { createEnvironmentProjectAtoms } from "@t3tools/client-runtime/state/projects";
import { createProjectEnvironmentAtoms } from "@t3tools/client-runtime/state/projects";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, WS_METHODS } from "@t3tools/contracts";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSnapshotAtom } from "./shell";
import { serverEnvironment } from "./server";

export const environmentProjects = createEnvironmentProjectAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: environmentSnapshotAtom,
  serverConfigValueAtom: serverEnvironment.configValueAtom,
});
export const projectEnvironment = createProjectEnvironmentAtoms(connectionAtomRuntime, {
  projectAtom: environmentProjects.projectAtom,
});

/** Counts the files saved from this device, so diffs of that environment know to re-read. */
export const savedFileCountAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(0).pipe(
    Atom.keepAlive,
    Atom.withLabel(`mobile:projects:saved-file-count:${environmentId}`),
  ),
);

/** Shows a file's saved contents wherever it is open, without waiting for a re-read. */
export function projectFileSaved(
  registry: AtomRegistry.AtomRegistry,
  target: Parameters<typeof projectEnvironment.optimisticFile>[0],
  contents: string,
): void {
  const { environmentId, cwd, relativePath } = target;
  const query = projectEnvironment.readFile({ environmentId, input: { cwd, relativePath } });
  registry.set(projectEnvironment.optimisticFile(target), {
    data: {
      relativePath,
      contents,
      byteLength: new TextEncoder().encode(contents).byteLength,
      truncated: false,
    },
    saved: true,
    confirmingQuery: query,
  });
  registry.refresh(query);
  registry.update(savedFileCountAtom(environmentId), (count) => count + 1);
}

export const projectContentSearch = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:projects:search-contents",
  tag: WS_METHODS.projectsSearchContents,
  staleTimeMs: 5_000,
  idleTtlMs: 60_000,
});
