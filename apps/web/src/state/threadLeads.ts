import { canCoordinate, createThreadLeadAtoms } from "@t3tools/client-runtime/state/threadLeads";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useEffect } from "react";
import { Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProject, readThreadShell } from "./entities";
import { environmentPresentations } from "./presentation";
import { environmentSession, sessionHasScope } from "./session";
import { threadFamilies } from "./threads";
import { environmentShell } from "./shell";

export const threadLeads = createThreadLeadAtoms(connectionAtomRuntime);

export const leadDirectoryAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const config = get(environmentPresentations.serverConfigsAtom).get(environmentId);
    if (
      config?.environment.capabilities.threadLeads !== true ||
      get(environmentShell.statusAtom(environmentId)) !== "live" ||
      !sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthOrchestrationReadScope,
      )
    )
      return null;
    const directory = get(threadLeads.directory({ environmentId, input: {} }));
    return directory._tag === "Success" ? directory.value : null;
  }).pipe(Atom.withLabel("thread-leads:directory")),
);

export const leadEditorAtom = Atom.make<ScopedThreadRef | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-leads:editor"),
);

export function readLeadAction(ref: ScopedThreadRef) {
  const { environmentId, threadId } = ref;
  const directory = appAtomRegistry.get(leadDirectoryAtom(environmentId));
  if (!directory) return null;
  const thread = readThreadShell(ref);
  if (!thread || !canCoordinate(thread)) return null;
  const project = readProject({ environmentId, projectId: thread.projectId });
  const config = appAtomRegistry.get(environmentPresentations.serverConfigsAtom).get(environmentId);
  if (
    !project ||
    project.archivedAt != null ||
    isScratchProject(project, config?.scratchWorkspaceRoot)
  )
    return null;
  const owner = directory.leads.find(
    (lead) => lead.projectId === thread.projectId && lead.linkedThreadIds.includes(threadId),
  );
  if (owner)
    return { id: "open-lead" as const, target: scopeThreadRef(environmentId, owner.threadId) };
  if (!appAtomRegistry.get(threadLeads.write.permissionAtom(environmentId))) return null;
  return {
    id: directory.leads.some((lead) => lead.threadId === threadId)
      ? ("edit-lead" as const)
      : ("promote-to-lead" as const),
    target: ref,
  };
}

export function runLeadAction(
  ref: ScopedThreadRef,
  id: "open-lead" | "edit-lead" | "promote-to-lead",
  navigate: (ref: ScopedThreadRef) => void,
) {
  const action = readLeadAction(ref);
  if (action?.id !== id) return;
  if (id === "open-lead") navigate(action.target);
  else appAtomRegistry.set(leadEditorAtom, ref);
}

export function useLeadLinkFamilies(
  environmentId: EnvironmentId,
  links: ReadonlyArray<ThreadId> | undefined,
) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain omitted older settled rows while the Lead view needs them
  useEffect(() => {
    if (!links?.length) return;
    const releases = links
      .filter((id) => !readThreadShell(scopeThreadRef(environmentId, id)))
      .map((id) => threadFamilies.mount(appAtomRegistry, environmentId, id));
    return () => {
      for (const release of releases) release();
    };
  }, [environmentId, links]);
}
