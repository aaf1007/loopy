import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isPickableProjectMember } from "@t3tools/client-runtime/state/project-grouping";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useEnvironmentShellStatus } from "~/state/shell";
import { useProjects } from "~/state/entities";
import { useEnvironmentIdentities } from "~/state/environments";
import { isElectron } from "~/env";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { WorkflowsEmpty } from "../workflows/WorkflowRunsView";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { StudioRunPage } from "./StudioRun";
import { StudioWorkspace } from "./StudioWorkspace";
import { resolveTarget } from "./studio.logic";

/** The workflow editor: one project's canvas, or one of its runs drawn on it. */
export function StudioPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/studio" });
  const projects = useProjects().filter(isPickableProjectMember);
  const identities = useEnvironmentIdentities();
  const project = resolveTarget(projects, search);
  const status = useEnvironmentShellStatus(project?.environmentId ?? null);
  const ref = project ? scopeProjectRef(project.environmentId, project.id) : null;
  const environmentLabel = project
    ? (identities.find((identity) => identity.environmentId === project.environmentId)?.label ??
      project.environmentId)
    : null;
  const destination = project ? `${project.title} · ${environmentLabel}` : "";
  const header = (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={gt("Back to workflows")}
        onClick={() =>
          void navigate({
            to: "/workflows",
            search: project ? { env: project.environmentId, project: project.id } : {},
          })
        }
      >
        <ArrowLeftIcon />
      </Button>
      <nav
        aria-label={gt("Workflows breadcrumb")}
        className="hidden min-w-0 max-w-1/3 items-center gap-1.5 text-sm sm:flex"
      >
        <Link
          to="/workflows"
          className="shrink-0 font-medium text-muted-foreground hover:text-foreground"
        >
          <T>Workflows</T>
        </Link>
        {project && (
          <>
            <span aria-hidden className="text-muted-foreground">
              /
            </span>
            <span className="truncate">{destination}</span>
          </>
        )}
      </nav>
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
          destination={destination}
          workflow={search.workflow}
        />
      ) : (
        <>
          <WorkspacePageHeader electron={isElectron} className="border-b">
            {header}
          </WorkspacePageHeader>
          <WorkflowsEmpty
            title={gt("Project unavailable")}
            description={
              <T>
                Reconnect, or pick another project&apos;s workflow in{" "}
                <Link to="/workflows" className="underline underline-offset-2">
                  Workflows
                </Link>
                .
              </T>
            }
          />
        </>
      )}
    </SidebarInset>
  );
}
