import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import type { StudioSummary } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useProjects, useServerConfigs } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import {
  workflowLibraryProjectKey,
  type WorkflowLibraryEntry,
  type WorkflowLibraryProject,
} from "./workflowLibrary.logic";

// The server answers a page of at most this many summaries.
const PAGE = 100;

/**
 * Projects on connected servers that keep saved workflows, without the holder of threads outside
 * any project. Editing them does not depend on the Labs switch, which only gates running
 * TypeScript workflows.
 */
export function useWorkflowLibraryProjects(): ReadonlyArray<WorkflowLibraryProject> {
  const projects = useProjects();
  const configs = useServerConfigs();
  const connected = useConnectedEnvironmentIds();
  const identities = useEnvironmentIdentities();
  const labels = new Map(identities.map((identity) => [identity.environmentId, identity.label]));
  return projects
    .filter(
      (project) =>
        isPickableProjectMember(project) &&
        project.isScratch !== true &&
        connected.includes(project.environmentId) &&
        configs.get(project.environmentId)?.environment.capabilities.studioStorage === true,
    )
    .map((project) => ({
      environmentId: project.environmentId,
      projectId: project.id,
      title: project.title,
      environmentLabel: labels.get(project.environmentId) ?? project.environmentId,
      workspaceRoot: project.workspaceRoot,
    }))
    .sort((left, right) => left.title.localeCompare(right.title));
}

/** Every saved workflow of `projects`, read again when the window regains focus. */
export function useWorkflowLibrary(projects: ReadonlyArray<WorkflowLibraryProject>) {
  const list = useAtomCommand(serverEnvironment.studioList, { reportFailure: false });
  const [entries, setEntries] = useState<ReadonlyMap<string, WorkflowLibraryEntry>>(
    () => new Map(),
  );
  const generation = useRef(0);
  const keys = projects.map(workflowLibraryProjectKey).join("\n");
  const readProject = async (project: WorkflowLibraryProject) => {
    const items: Array<StudioSummary> = [];
    for (;;) {
      const after = items.at(-1)?.id;
      const result = await list({
        environmentId: project.environmentId,
        input: { projectId: project.projectId, ...(after === undefined ? {} : { after }) },
      });
      if (result._tag !== "Success") return null;
      items.push(...result.value);
      if (result.value.length < PAGE) return items;
    }
  };
  /** Reads the projects named by `wanted` keys again, forgetting projects no longer listed. */
  const load = useStableCallback((wanted: ReadonlyArray<string>) => {
    const current = ++generation.current;
    const targets = projects.filter((project) =>
      wanted.includes(workflowLibraryProjectKey(project)),
    );
    setEntries((previous) => {
      const next = new Map<string, WorkflowLibraryEntry>();
      for (const project of targets) {
        const key = workflowLibraryProjectKey(project);
        const items = previous.get(key)?.items;
        next.set(key, items === undefined ? { status: "loading" } : { status: "loading", items });
      }
      return next;
    });
    for (const project of targets) {
      const key = workflowLibraryProjectKey(project);
      void readProject(project).then((items) => {
        if (current !== generation.current) return;
        setEntries((previous) => {
          const next = new Map(previous);
          const known = previous.get(key)?.items;
          next.set(
            key,
            items !== null
              ? { status: "ready", items }
              : known === undefined
                ? { status: "failed" }
                : { status: "failed", items: known },
          );
          return next;
        });
      });
    }
  });
  const refresh = () => load(keys === "" ? [] : keys.split("\n"));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Saved workflows live on each server; read them when the projects change or the window returns.
  useEffect(() => {
    const read = () => load(keys === "" ? [] : keys.split("\n"));
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [keys, load]);
  return { entries, refresh };
}
