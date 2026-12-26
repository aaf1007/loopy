import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { WorkflowIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { clearSearchOnEscape } from "~/lib/escapeKey";
import { useServerConfigs } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useUiStateStore } from "~/uiStateStore";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useWorkflowLibrary } from "./useWorkflowLibrary";
import { RelativeLabel } from "./WorkflowRunFeed";
import { WorkflowsEmpty } from "./WorkflowRunsView";
import {
  inWorkflowLibraryScope,
  workflowLibraryProjectKey,
  workflowLibraryRows,
  type WorkflowLibraryProject,
  type WorkflowLibraryRow,
  type WorkflowLibraryScope,
} from "./workflowLibrary.logic";

const WorkflowBatchDialog = lazy(() =>
  import("./WorkflowBatchDialog").then((module) => ({ default: module.WorkflowBatchDialog })),
);

function BatchButton({
  project,
  onClick,
}: {
  project: WorkflowLibraryProject;
  onClick: () => void;
}) {
  const gt = useGT();
  const permitted = useAtomValue(
    serverEnvironment.workflowBatchStart.permissionAtom(project.environmentId),
  );
  return permitted ? (
    <Button variant="outline" size="xs" onClick={onClick}>
      {gt("Run across a profile")}
    </Button>
  ) : null;
}

const scopeValue = (scope: WorkflowLibraryScope) =>
  JSON.stringify([scope.env ?? null, scope.project ?? null]);

function readScopeValue(value: string): WorkflowLibraryScope {
  const [env, project] = JSON.parse(value) as [string | null, string | null];
  return {
    ...(env === null ? {} : { env }),
    ...(project === null ? {} : { project }),
  };
}

/** Narrows a list to one server or project; every server shows its name once there are two. */
export function WorkflowScopeSelect({
  projects,
  scope,
  onChange,
}: {
  readonly projects: ReadonlyArray<WorkflowLibraryProject>;
  readonly scope: WorkflowLibraryScope;
  readonly onChange: (scope: WorkflowLibraryScope) => void;
}) {
  const gt = useGT();
  const servers = [
    ...new Map(projects.map((project) => [project.environmentId, project.environmentLabel])),
  ];
  const several = servers.length > 1;
  const projectLabel = (project: WorkflowLibraryProject) =>
    several ? `${project.title} · ${project.environmentLabel}` : project.title;
  const scoped = projects.find(
    (project) => project.environmentId === scope.env && project.projectId === scope.project,
  );
  const label =
    scope.project !== undefined
      ? scoped === undefined
        ? gt("Project unavailable")
        : projectLabel(scoped)
      : scope.env !== undefined
        ? gt("All projects on {server}", {
            server: servers.find(([id]) => id === scope.env)?.[1] ?? scope.env,
          })
        : gt("All projects");
  return (
    <Select
      value={scopeValue(scope)}
      onValueChange={(value) => {
        if (value !== null) onChange(readScopeValue(value));
      }}
    >
      <SelectTrigger size="sm" className="w-auto max-w-64" aria-label={gt("Projects to show")}>
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <SelectItem value={scopeValue({})}>{gt("All projects")}</SelectItem>
        {several
          ? servers.map(([environmentId, environmentLabel]) => (
              <SelectItem key={environmentId} value={scopeValue({ env: environmentId })}>
                {gt("All projects on {server}", { server: environmentLabel })}
              </SelectItem>
            ))
          : null}
        {projects.map((project) => (
          <SelectItem
            key={workflowLibraryProjectKey(project)}
            value={scopeValue({ env: project.environmentId, project: project.projectId })}
          >
            {projectLabel(project)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** Saved workflows of every project in scope, newest first, each opening its canvas. */
export function WorkflowLibrary({
  projects,
  scope,
  onScopeChange,
}: {
  readonly projects: ReadonlyArray<WorkflowLibraryProject>;
  readonly scope: WorkflowLibraryScope;
  readonly onScopeChange: (scope: WorkflowLibraryScope) => void;
  /** Absent when this client may not create workflows. */
}) {
  const gt = useGT();
  const configs = useServerConfigs();
  const profiles = useUiStateStore((state) => state.projectProfiles);
  const [batch, setBatch] = useState<WorkflowLibraryRow | null>(null);
  const [query, setQuery] = useState("");
  const { entries, refresh } = useWorkflowLibrary(projects);
  const rows = workflowLibraryRows(projects, entries, scope, query);
  const scoped = projects.filter((project) => inWorkflowLibraryScope(project, scope));
  const entryOf = (project: WorkflowLibraryProject) =>
    entries.get(workflowLibraryProjectKey(project));
  const loading = scoped.some((project) => {
    const entry = entryOf(project);
    return entry === undefined || (entry.status === "loading" && entry.items === undefined);
  });
  const failed = scoped.filter((project) => entryOf(project)?.status === "failed");
  const several = new Set(projects.map((project) => project.environmentId)).size > 1;

  if (projects.length === 0) {
    return (
      <WorkflowsEmpty
        title={gt("No projects yet")}
        description={gt("Add a project to build workflows for it.")}
      />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-3">
        <Input
          type="text"
          role="searchbox"
          enterKeyHint="search"
          size="sm"
          className="min-w-40 flex-1"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => clearSearchOnEscape(event, query, () => setQuery(""))}
          placeholder={gt("Search workflows…")}
          aria-label={gt("Search workflows")}
        />
        <WorkflowScopeSelect projects={projects} scope={scope} onChange={onScopeChange} />
      </div>
      {failed.length === 0 ? null : (
        <div
          role="alert"
          className="mx-4 mb-2 flex shrink-0 items-center gap-3 rounded-md border bg-destructive/4 px-3 py-2 text-xs"
        >
          <span className="min-w-0 flex-1 text-muted-foreground">
            {gt("Could not load the workflows of {projects}.", {
              projects: failed.map((project) => project.title).join(", "),
            })}
          </span>
          <Button size="xs" variant="outline" onClick={refresh}>
            <T>Retry</T>
          </Button>
        </div>
      )}
      {rows.length === 0 ? (
        loading ? (
          <p className="px-4 py-2 text-sm text-muted-foreground" role="status">
            <T>Loading workflows…</T>
          </p>
        ) : query.trim() !== "" ? (
          <WorkflowsEmpty
            title={gt("No workflows match")}
            description={gt("Try another name, or show all projects.")}
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
            <WorkflowsEmpty
              title={gt("No workflows yet")}
              description={gt(
                "A workflow chains agents, checks and approvals into steps you can run again.",
              )}
            />
          </div>
        )
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <ul className="flex flex-col gap-1 px-2 pb-4" aria-label={gt("Workflows")}>
            {rows.map(({ project, summary }) => (
              <li
                key={`${workflowLibraryProjectKey(project)}\u0000${summary.id}`}
                className="flex items-center gap-2"
              >
                <Link
                  to="/studio"
                  search={{
                    env: project.environmentId,
                    project: project.projectId,
                    workflow: summary.id,
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <WorkflowIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{summary.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {several ? `${project.title} · ${project.environmentLabel}` : project.title}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    <RelativeLabel value={new Date(summary.updatedAt).toISOString()} />
                  </span>
                </Link>
                {profiles.length > 0 &&
                configs.get(project.environmentId)?.environment.capabilities.workflowBatches &&
                configs.get(project.environmentId)?.settings.workflowsEnabled ? (
                  <BatchButton project={project} onClick={() => setBatch({ project, summary })} />
                ) : null}
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
      {batch ? (
        <Suspense fallback={null}>
          <WorkflowBatchDialog profiles={profiles} row={batch} onClose={() => setBatch(null)} />
        </Suspense>
      ) : null}
    </div>
  );
}
