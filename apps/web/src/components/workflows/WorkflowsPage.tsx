import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ProjectId, type WorkflowRunReference } from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, FileCode2Icon, PlusIcon } from "lucide-react";
import { lazy, Suspense, useState, type MouseEvent } from "react";

import { isElectron } from "~/env";
import { type FileContextMenuAction, useFileContextMenu } from "../../fileContextMenu";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useWorkflowEnvironmentIds } from "./useWorkflowEnvironmentIds";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { useWorkflowLibraryProjects } from "./useWorkflowLibrary";
import { WorkflowAutomations } from "./WorkflowAutomations";
import { WorkflowCreateDialog } from "./WorkflowCreateDialog";
import { WorkflowLibrary, WorkflowScopeSelect } from "./WorkflowLibrary";
import {
  inWorkflowLibraryScope,
  workflowCreateTarget,
  workflowLibraryProjectKey,
  type WorkflowLibraryProject,
  type WorkflowLibraryScope,
} from "./workflowLibrary.logic";
import { WorkflowRunsView, WorkflowsEmpty } from "./WorkflowRunsView";
import WorkflowPane from "./WorkflowPane";
import {
  activeWorkflowPaneTab,
  toggleWorkflowPaneTab,
  type WorkflowPaneState,
} from "./workflowPane.logic";
import {
  WORKFLOWS_TABS,
  workflowPaneState,
  workflowsTabSearch,
  workflowsView,
  type WorkflowsSearch,
  type WorkflowsTab,
} from "./workflowsSearch.logic";

const COPY_PATH = "copy-path";

// The editor brings the code view's highlighter with it, which the run list has no use for.
const WorkflowDefinitionEditor = lazy(() => import("./WorkflowDefinitionEditor"));

const TAB_LABELS: Record<WorkflowsTab, string> = {
  library: msg("My workflows", { $context: "tab: the workflows the user saved" }),
  runs: msg("Runs", { $context: "tab: workflow runs" }),
  automations: msg("Automations", { $context: "tab: workflow schedules and triggers" }),
};

export function WorkflowsPage() {
  const search: WorkflowsSearch = useSearch({ from: "/_chat/workflows" });
  const navigate = useNavigate();
  const gt = useGT();
  const m = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedIds = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const workflowIds = useWorkflowEnvironmentIds();
  const libraryProjects = useWorkflowLibraryProjects();
  const view = workflowsView(search);
  const editing = view === "definitions";
  // Runs and TypeScript files need workflows on in Labs; a connected server with them off says so.
  const connected = environments.filter((environment) =>
    workflowIds.includes(environment.environmentId),
  );
  const asked = search.env === undefined ? null : EnvironmentId.make(search.env);
  const turnedOff =
    asked === null
      ? workflowIds.length === 0 && connectedIds.length > 0
      : connectedIds.includes(asked) && !workflowIds.includes(asked);
  // An environment the address names is kept while it is away: its run and file mean nothing on
  // another server.
  const environmentId =
    asked !== null
      ? (connected.find((environment) => environment.environmentId === asked)?.environmentId ??
        null)
      : (connected.find((environment) => environment.environmentId === primaryEnvironmentId)
          ?.environmentId ??
        connected[0]?.environmentId ??
        null);
  const select = (next: WorkflowsSearch) =>
    void navigate({ to: "/workflows", search: next, replace: true });
  // A level of the page, which the browser's Back should step out of again.
  const go = (next: WorkflowsSearch) => void navigate({ to: "/workflows", search: next });
  // Opening a run or file pins the environment it is on, so the same address never means another.
  const pinned = environmentId ?? search.env;
  const env = {
    ...(pinned === undefined ? {} : { env: pinned }),
    ...(search.project === undefined ? {} : { project: search.project }),
  };
  const away =
    asked !== null && environmentId === null && !turnedOff
      ? (environments.find((environment) => environment.environmentId === asked)?.label ?? asked)
      : null;
  const run = search.run === undefined ? {} : { run: search.run };
  // An open file stays open while its environment is away, so a draft in it is not lost.
  const fileEnvironmentId =
    environmentId ?? (search.file === undefined || turnedOff ? null : asked);
  const [fileActions, setFileActions] = useState<HTMLElement | null>(null);
  const definitions = useEnvironmentQuery(
    fileEnvironmentId === null || search.file === undefined
      ? null
      : serverEnvironment.workflowDefinition({ environmentId: fileEnvironmentId, input: {} }),
  );
  const fileMenu = useFileContextMenu(fileEnvironmentId);
  /** What a right click on the open file's name offers: its path, and the editors on that machine. */
  const showFileMenu = (event: MouseEvent) => {
    const api = readLocalApi();
    const directory = definitions.data?.directory;
    if (api === undefined || directory === undefined || search.file === undefined) return;
    event.preventDefault();
    const path = `${directory}/${search.file}`;
    const target = { environmentId: fileEnvironmentId, filePath: path, workspaceRoot: undefined };
    void api.contextMenu
      .show([{ id: COPY_PATH, label: gt("Copy path") }, ...fileMenu.buildItems(target)], {
        x: event.clientX,
        y: event.clientY,
      })
      .then((picked) => {
        if (picked === null) return;
        if (picked === COPY_PATH) return void navigator.clipboard.writeText(path);
        return fileMenu.activate(picked as FileContextMenuAction, target);
      });
  };
  // The run stays in the address, so the breadcrumb back to the runs reopens it.
  const openDefinitions = (file: string | null) =>
    go({ ...env, ...run, definitions: true, ...(file === null ? {} : { file }) });
  // What is open beside the run, which belongs to the run: picking another one closes it.
  const pane: WorkflowPaneState =
    environmentId === null || view !== "runs" ? {} : workflowPaneState(search);
  const paneOpen = pane.pane !== undefined;
  const shownTab = activeWorkflowPaneTab(pane);
  // Opening something pins the run it is from, so the address keeps naming the run it belongs to.
  const togglePane = (runId: string, tab: Parameters<typeof toggleWorkflowPaneTab>[1]) =>
    select({ ...env, run: runId, ...toggleWorkflowPaneTab(pane, tab) });

  // Saved workflows are scoped by server and project, whatever the Labs switch says.
  const scope: WorkflowLibraryScope = { env: search.env, project: search.project };
  const changeScope = (next: WorkflowLibraryScope) =>
    select({
      ...(typeof search.tab === "string" ? { tab: search.tab } : {}),
      ...(next.env === undefined ? {} : { env: next.env }),
      ...(next.project === undefined ? {} : { project: next.project }),
    });
  const createTarget = workflowCreateTarget(libraryProjects, scope);
  const openCreate =
    libraryProjects.length === 0 ? null : () => select({ ...search, create: true });
  const { create: _create, ...withoutCreate } = search;
  const closeCreate = () => select(withoutCreate);
  const automationsEnvironmentId =
    asked !== null
      ? connectedIds.includes(asked)
        ? asked
        : null
      : ((primaryEnvironmentId !== null && connectedIds.includes(primaryEnvironmentId)
          ? primaryEnvironmentId
          : null) ??
        connectedIds[0] ??
        null);
  const automationsProjectId =
    search.project !== undefined && automationsEnvironmentId === asked
      ? ProjectId.make(search.project)
      : undefined;

  const notConnected = (
    <WorkflowsEmpty
      title={gt("No environment connected")}
      description={gt("Connect an environment to see its workflows.")}
    />
  );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1">
        {/* Below md there is room for one thing, and an open pane is that thing. */}
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col bg-background",
            paneOpen ? "hidden md:flex" : "flex",
          )}
        >
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={!paneOpen}
            className={editing ? "border-b" : undefined}
          >
            <WorkspaceBreadcrumb ariaLabel={gt("Workflows breadcrumb")} className="flex-1">
              <WorkspaceBreadcrumbItem current={!editing}>
                {editing ? (
                  <button
                    type="button"
                    onClick={() => go({ ...env, ...run })}
                    className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <WorkspaceBreadcrumbText>
                      <T>Workflows</T>
                    </WorkspaceBreadcrumbText>
                  </button>
                ) : (
                  <h1 className="truncate">
                    <T>Workflows</T>
                  </h1>
                )}
              </WorkspaceBreadcrumbItem>
              {editing ? (
                <>
                  <WorkspaceBreadcrumbSeparator>
                    <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                  </WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbItem current={search.file === undefined}>
                    {search.file === undefined ? (
                      <h1 className="truncate">
                        <T context="TypeScript workflow definition files">TypeScript</T>
                      </h1>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openDefinitions(null)}
                        className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <WorkspaceBreadcrumbText>
                          <T context="TypeScript workflow definition files">TypeScript</T>
                        </WorkspaceBreadcrumbText>
                      </button>
                    )}
                  </WorkspaceBreadcrumbItem>
                </>
              ) : null}
              {search.file === undefined ? null : (
                <>
                  <WorkspaceBreadcrumbSeparator>
                    <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                  </WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
                    <h1 className="min-w-0" onContextMenu={showFileMenu}>
                      <WorkspaceBreadcrumbText className="font-mono">
                        {search.file}
                      </WorkspaceBreadcrumbText>
                    </h1>
                  </WorkspaceBreadcrumbItem>
                </>
              )}
            </WorkspaceBreadcrumb>
            {(editing || view === "runs") &&
            ((connected.length > 1 && environmentId !== null) ||
              ((away !== null || turnedOff) && connected.length > 0)) ? (
              <Select
                value={environmentId ?? asked}
                onValueChange={(value) => {
                  // A file means nothing on another server, so only the file list stays open.
                  if (value !== null)
                    select(
                      editing ? { env: value, definitions: true } : { tab: "runs", env: value },
                    );
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={gt("Environment", { $context: "a T3 Code server to pick" })}
                >
                  <SelectValue>
                    {away ??
                      (turnedOff
                        ? environments.find((environment) => environment.environmentId === asked)
                            ?.label
                        : undefined) ??
                      connected.find((environment) => environment.environmentId === environmentId)
                        ?.label ??
                      environmentId}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {connected.map((environment) => (
                    <SelectItem key={environment.environmentId} value={environment.environmentId}>
                      {environment.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            {view === "automations" && libraryProjects.length > 0 ? (
              <WorkflowScopeSelect
                projects={libraryProjects}
                scope={scope}
                onChange={changeScope}
              />
            ) : null}
            {search.file === undefined ? null : (
              <div ref={setFileActions} className="flex shrink-0 items-center gap-2" />
            )}
            {environmentId === null || editing ? null : (
              <Menu>
                <MenuTrigger render={<Button size="sm" variant="ghost" />}>
                  <T context="menu of options for experienced users">Advanced</T>
                  <ChevronDownIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem onClick={() => openDefinitions(null)}>
                    <FileCode2Icon />
                    <T>Edit TypeScript workflows</T>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            )}
            {editing || openCreate === null ? null : (
              <NewWorkflowButton
                environmentId={createTarget?.environmentId ?? null}
                onClick={openCreate}
              />
            )}
          </WorkspacePageHeader>
          {editing ? null : (
            <nav
              aria-label={gt("Workflows sections")}
              className="flex shrink-0 gap-4 border-b pl-(--workspace-gutter-start) pr-(--workspace-gutter-end) text-sm"
            >
              {WORKFLOWS_TABS.map((tab) => (
                <Link
                  key={tab}
                  to="/workflows"
                  search={workflowsTabSearch(search, tab)}
                  aria-current={view === tab ? "page" : undefined}
                  className={cn(
                    "-mb-px border-b-2 py-2 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    view === tab
                      ? "border-foreground font-medium text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m(TAB_LABELS[tab])}
                </Link>
              ))}
            </nav>
          )}
          {view === "library" ? (
            connectedIds.length === 0 ? (
              notConnected
            ) : (
              <WorkflowLibrary
                projects={libraryProjects}
                scope={scope}
                onScopeChange={changeScope}
              />
            )
          ) : view === "automations" ? (
            automationsEnvironmentId === null ? (
              notConnected
            ) : (
              <WorkflowAutomations
                key={automationsEnvironmentId}
                environmentId={automationsEnvironmentId}
                {...(automationsProjectId === undefined ? {} : { projectId: automationsProjectId })}
              />
            )
          ) : editing && fileEnvironmentId !== null ? (
            <Suspense
              fallback={
                <p className="p-6 text-sm text-muted-foreground" role="status">
                  <T>Loading the editor…</T>
                </p>
              }
            >
              <WorkflowDefinitionEditor
                key={fileEnvironmentId}
                environmentId={fileEnvironmentId}
                file={search.file ?? null}
                away={away}
                onOpen={openDefinitions}
                actions={fileActions}
              />
            </Suspense>
          ) : away !== null ? (
            <WorkflowsEmpty
              title={gt("{name} is not connected", { name: away })}
              description={gt(
                "Its workflows show again when it reconnects. Pick another environment to see its runs.",
              )}
            />
          ) : turnedOff ? (
            <WorkflowsEmpty
              title={gt("Workflow runs are off")}
              description={
                <T>
                  Turn them on for this server in{" "}
                  <Link to="/settings/labs" className="underline underline-offset-2">
                    Settings → Labs
                  </Link>
                  . Saved workflows stay editable under My workflows.
                </T>
              }
            />
          ) : environmentId === null ? (
            <WorkflowsEmpty
              title={gt("No environment connected")}
              description={gt("Connect an environment to see its workflow runs.")}
            />
          ) : (
            <WorkflowRunsView
              key={JSON.stringify([environmentId, search.project])}
              defaultProjectId={search.project}
              onOpenDefinitions={() => openDefinitions(null)}
              environmentId={environmentId}
              selectedRunId={search.run ?? null}
              paneOpen={paneOpen}
              shownTab={shownTab}
              onSelect={(runId) =>
                select(runId === null ? { tab: "runs", ...env } : { ...env, run: runId })
              }
              onOpenThread={(runId, thread) =>
                togglePane(runId, {
                  thread: thread.threadId,
                  ...(thread.environmentId === null ? {} : { env: thread.environmentId }),
                })
              }
              onOpenReference={(runId, reference: WorkflowRunReference) =>
                togglePane(runId, { kind: reference.kind, key: reference.key })
              }
            />
          )}
        </div>
        {environmentId === null || !paneOpen ? null : (
          <aside
            aria-label={gt("Beside the run")}
            className="min-h-0 w-full shrink-0 bg-background md:w-1/2 md:max-w-2xl md:border-s"
          >
            <WorkflowPane
              environmentId={environmentId}
              runId={search.run ?? null}
              state={pane}
              onChange={(next) => select({ ...env, ...run, ...next })}
            />
          </aside>
        )}
      </div>
      {search.create !== true || editing ? null : createTarget !== null ? (
        <WorkflowCreateDialog
          key={workflowLibraryProjectKey(createTarget)}
          environmentId={createTarget.environmentId}
          projectId={createTarget.projectId}
          onClose={closeCreate}
        />
      ) : (
        <WorkflowProjectPicker
          projects={
            libraryProjects.some((project) => inWorkflowLibraryScope(project, scope))
              ? libraryProjects.filter((project) => inWorkflowLibraryScope(project, scope))
              : libraryProjects
          }
          onPick={(project) =>
            select({ env: project.environmentId, project: project.projectId, create: true })
          }
          onClose={closeCreate}
        />
      )}
    </SidebarInset>
  );
}

function NewWorkflowButton({
  environmentId,
  onClick,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly onClick: () => void;
}) {
  return environmentId === null ? (
    <NewWorkflowButtonView onClick={onClick} />
  ) : (
    <PermittedNewWorkflowButton environmentId={environmentId} onClick={onClick} />
  );
}

function PermittedNewWorkflowButton({
  environmentId,
  onClick,
}: {
  readonly environmentId: EnvironmentId;
  readonly onClick: () => void;
}) {
  const allowed = useAtomValue(serverEnvironment.studioWrite.permissionAtom(environmentId));
  return allowed ? <NewWorkflowButtonView onClick={onClick} /> : null;
}

function NewWorkflowButtonView({ onClick }: { readonly onClick: () => void }) {
  return (
    <Button size="sm" onClick={onClick}>
      <PlusIcon />
      <T>New workflow</T>
    </Button>
  );
}

/** New workflow asks which project the workflow belongs to when the page names none. */
function WorkflowProjectPicker({
  projects,
  onPick,
  onClose,
}: {
  readonly projects: ReadonlyArray<WorkflowLibraryProject>;
  readonly onPick: (project: WorkflowLibraryProject) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const several = new Set(projects.map((project) => project.environmentId)).size > 1;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt("New workflow")}</DialogTitle>
          <DialogDescription>
            {projects.length === 0
              ? gt("Add a project first. Each workflow belongs to a project.")
              : gt("Choose the project this workflow belongs to.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-1">
            {projects.map((project) => (
              <WorkflowProjectChoice
                key={workflowLibraryProjectKey(project)}
                project={project}
                label={several ? `${project.title} · ${project.environmentLabel}` : project.title}
                onPick={onPick}
              />
            ))}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function WorkflowProjectChoice({
  project,
  label,
  onPick,
}: {
  readonly project: WorkflowLibraryProject;
  readonly label: string;
  readonly onPick: (project: WorkflowLibraryProject) => void;
}) {
  const allowed = useAtomValue(serverEnvironment.studioWrite.permissionAtom(project.environmentId));
  return (
    <button
      type="button"
      disabled={!allowed}
      onClick={() => onPick(project)}
      className="rounded-lg border p-3 text-left enabled:hover:bg-accent disabled:opacity-60 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="block truncate text-sm font-medium">{label}</span>
      <span className="block truncate text-xs text-muted-foreground">{project.workspaceRoot}</span>
    </button>
  );
}
