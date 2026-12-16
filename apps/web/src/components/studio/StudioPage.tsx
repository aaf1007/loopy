import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ChevronDownIcon, WorkflowIcon } from "lucide-react";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useEnvironmentShellStatus } from "~/state/shell";
import { isElectron } from "~/env";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { StudioRunPage } from "./StudioRun";
import { StudioWorkspace } from "./StudioWorkspace";
import { resolveTarget } from "./studio.logic";

export function StudioPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const back = useNavigateToMainApp();
  const search = useSearch({ from: "/_chat/studio" });
  const groups = pickableProjectGroups(useSidebarProjectGroups());
  const members = groups.flatMap((g) => g.memberProjects);
  const requested = resolveTarget(members, search);
  const project = search.choose ? null : requested;
  const group =
    search.choose && requested
      ? groups.find((g) => g.memberProjects.includes(requested))
      : undefined;
  const status = useEnvironmentShellStatus(project?.environmentId ?? null);
  const ref = project ? scopeProjectRef(project.environmentId, project.id) : null;
  const missing =
    !requested &&
    (search.env !== undefined || search.project !== undefined || search.workflow !== undefined);
  const header = (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={gt("Back to app")}
        onClick={() => void back()}
      >
        <ArrowLeftIcon />
      </Button>
      <h1 className="hidden items-center gap-2 text-sm font-medium sm:flex">
        <WorkflowIcon className="size-4" />
        {gt("Studio")}
      </h1>
      {project && (
        <div className="hidden min-w-0 max-w-1/3 sm:block">
          <Button
            size="sm"
            variant="ghost"
            className="max-w-full"
            onClick={() => void navigate({ to: "/studio", search: { choose: true } })}
          >
            <span className="truncate">
              {project.title} · {project.environmentLabel ?? project.environmentId}
            </span>
            <ChevronDownIcon />
          </Button>
        </div>
      )}
    </>
  );
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden">
      {ref && project && search.run ? (
        <StudioRunPage
          key={JSON.stringify([scopedProjectKey(ref), search.run])}
          project={ref}
          runId={search.run}
          header={header}
        />
      ) : ref && project ? (
        <StudioWorkspace
          key={JSON.stringify([scopedProjectKey(ref), search.workflow])}
          project={ref}
          cwd={project.workspaceRoot}
          header={header}
          live={status === "live"}
          destination={project.title + " · " + (project.environmentLabel ?? project.environmentId)}
          workflow={search.workflow}
        />
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron} className="border-b">
            {header}
          </WorkspacePageHeader>
          <div className="mx-auto flex min-h-0 w-full max-w-lg flex-col gap-2 overflow-y-auto p-6">
            <h2 className="text-base font-medium">
              {missing ? gt("Project unavailable") : gt("Choose a project")}
            </h2>
            {missing && (
              <p className="text-sm text-muted-foreground">
                {gt("Reconnect or choose another project.")}
              </p>
            )}
            {(group?.memberProjects ?? members).map((p) => (
              <button
                key={scopedProjectKey(scopeProjectRef(p.environmentId, p.id))}
                type="button"
                className="rounded-lg border p-3 text-left hover:bg-accent"
                onClick={() =>
                  void navigate({ to: "/studio", search: { env: p.environmentId, project: p.id } })
                }
              >
                <span className="block truncate text-sm font-medium">
                  {p.title} · {p.environmentLabel ?? p.environmentId}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {p.workspaceRoot}
                </span>
              </button>
            ))}
            {!members.length && <p>{gt("Add a project to get started.")}</p>}
          </div>
        </>
      )}
    </SidebarInset>
  );
}
