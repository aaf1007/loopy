import type { ProjectProfile } from "@t3tools/client-runtime/state/project-profiles";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../rpc/atomRegistry";

export type ProjectProfileEditorRequest =
  | { profile: ProjectProfile }
  | { projectKeys?: readonly string[] };

export const projectProfileEditorAtom = Atom.make<ProjectProfileEditorRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("project-profile:editor"),
);

export function openProjectProfileEditor(request: ProjectProfileEditorRequest = {}): void {
  appAtomRegistry.set(projectProfileEditorAtom, request);
}
