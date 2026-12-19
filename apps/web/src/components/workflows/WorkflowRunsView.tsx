import { type EnvironmentId, type WorkflowRunReference } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { WorkflowIcon } from "lucide-react";
import { lazy, Suspense, useState, type ComponentProps, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  RelativeLabel,
  useWorkflowProjectTitles,
  WorkflowChip,
  WorkflowRunFeed,
  WorkflowStateWord,
  type WorkflowThreadTarget,
} from "./WorkflowRunFeed";
import type { WorkflowPaneTab } from "./workflowPane.logic";
import {
  allWorkflowRunNodes,
  defaultWorkflowRunId,
  groupWorkflowRuns,
  listedWorkflowRuns,
  workflowChoiceTriggerLine,
  workflowDefinitionFileOf,
  workflowRunBucket,
  workflowRunChoices,
  workflowRunIdentity,
  workflowRunLists,
  workflowRunMatches,
  workflowRunNow,
  workflowRunSource,
  workflowRunSourceLabel,
  type WorkflowRunFilter,
  type WorkflowRunNode,
} from "@t3tools/client-runtime/workflows";

// The graph view brings the canvas with it, which a list of code workflows has no use for.
const StudioRunInspector = lazy(() =>
  import("../studio/StudioRun").then((module) => ({ default: module.StudioRunInspector })),
);

const WORKFLOWS_GUIDE_URL = "https://github.com/aaf1007/loopy/blob/main/docs/user/workflows.md";
const EVERY = "";
const STATUSES: Record<WorkflowRunFilter, string> = {
  all: msg("All runs", { $context: "filter: every workflow run" }),
  running: msg("Running", { $context: "filter: workflow runs under way" }),
  "needs-approval": msg("Needs approval", {
    $context: "filter: workflow runs that wait on an answer",
  }),
  completed: msg("Completed", { $context: "filter: workflow runs that ended" }),
  failed: msg("Failed", { $context: "filter: workflow runs paused or stopped by a failure" }),
  cancelled: msg("Cancelled", { $context: "filter: workflow runs someone cancelled" }),
};
const STATUS_ORDER = Object.keys(STATUSES) as ReadonlyArray<WorkflowRunFilter>;
const NOTHING: Record<WorkflowRunFilter, string> = {
  all: msg("No runs yet."),
  running: msg("Nothing is running."),
  "needs-approval": msg("Nothing waits on you."),
  completed: msg("Nothing has completed yet."),
  failed: msg("Nothing has failed."),
  cancelled: msg("Nothing was cancelled."),
};

/** Where a run's workflow is edited: a visual one in its project, one in code in its file. */
export type WorkflowOpenTarget =
  | { readonly kind: "visual"; readonly projectId: string; readonly workflowId: string }
  | { readonly kind: "code"; readonly workflow: string; readonly file: string | null };

export function WorkflowsEmpty({
  title,
  description,
}: {
  readonly title: string;
  readonly description: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <WorkflowIcon />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}

/**
 * One environment's runs, of visual workflows and of ones in code: the list to pick from, and the
 * picked run told as a feed, with the graph it ran when it is visual.
 */
export function WorkflowRunsView({
  environmentId,
  selectedRunId,
  paneOpen,
  shownTab,
  onSelect,
  onOpenThread,
  onOpenReference,
  onOpenDefinitions,
  defaultProjectId,
  onOpenWorkflow,
}: {
  readonly environmentId: EnvironmentId;
  readonly selectedRunId: string | null;
  /** Something is open beside the run, so the list makes room below `xl`. */
  readonly paneOpen: boolean;
  /** What shows beside the run, so what opened it can say so. */
  readonly shownTab: WorkflowPaneTab | null;
  readonly onSelect: (runId: string | null) => void;
  readonly onOpenThread: (runId: string, thread: WorkflowThreadTarget) => void;
  readonly onOpenReference: (runId: string, reference: WorkflowRunReference) => void;
  readonly onOpenDefinitions: () => void;
  /** The project the list opens narrowed to, as when Workflows is opened from a project. */
  readonly defaultProjectId?: string | undefined;
  /** Where "Open workflow" goes; by default the editor each kind has today. */
  readonly onOpenWorkflow?: ((target: WorkflowOpenTarget) => void) | undefined;
}) {
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const [status, setStatus] = useState<WorkflowRunFilter>("all");
  const [pickedProject, setProject] = useState(defaultProjectId ?? EVERY);
  const [pickedWorkflow, setWorkflow] = useState(EVERY);
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const projectTitles = useWorkflowProjectTitles(environmentId);
  const [showSkipped, setShowSkipped] = useState(false);
  const snapshot = live.data;
  if (live.error) {
    return <WorkflowsEmpty title={gt("Could not load workflow runs")} description={live.error} />;
  }
  if (!snapshot) {
    return (
      <p className="p-6 text-sm text-muted-foreground" role="status">
        <T>Loading workflow runs…</T>
      </p>
    );
  }
  // A broken file is said even where nothing has run, or its workflows would just seem missing.
  const problemAlert =
    snapshot.definition?.problem == null ? null : (
      <div
        role="alert"
        className="flex shrink-0 items-center gap-3 border-b bg-destructive/4 px-4 py-2 text-xs"
      >
        <span className="min-w-0 flex-1 text-muted-foreground">
          <T>
            <span className="font-medium text-destructive-foreground">
              A workflow file has a problem.
            </span>{" "}
            The last version that did keeps running.
          </T>
        </span>
        <Button size="xs" variant="outline" onClick={onOpenDefinitions}>
          <T>Open the file</T>
        </Button>
      </div>
    );
  const withProblem = (empty: ReactNode) =>
    problemAlert === null ? (
      empty
    ) : (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {problemAlert}
        {empty}
      </div>
    );
  const notHere = (
    <WorkflowsEmpty
      title={gt("This run is not here")}
      description={
        <T>
          This environment has no run with that link.{" "}
          <button
            type="button"
            className="cursor-pointer underline underline-offset-2 hover:text-foreground"
            onClick={() => onSelect(null)}
          >
            Back to the runs
          </button>
        </T>
      }
    />
  );
  // A link to a run says it is not here, even where nothing has run at all.
  if (snapshot.runs.length === 0 && snapshot.workflows.length === 0 && selectedRunId !== null) {
    return withProblem(notHere);
  }
  if (snapshot.runs.length === 0 && snapshot.workflows.length === 0) {
    return withProblem(
      <WorkflowsEmpty
        title={gt("No workflow runs yet")}
        description={
          <T>
            A workflow ties agents, code, schedules and questions to you into one run that survives
            restarts. Write one under{" "}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={onOpenDefinitions}
            >
              Definitions
            </button>
            , or ask an agent to.{" "}
            <a
              href={WORKFLOWS_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-foreground"
            >
              Read the guide
            </a>
          </T>
        }
      />,
    );
  }
  // A skipped run opened by its link is shown all the same.
  const openedSkipped = snapshot.runs.some(
    (run) => run.runId === selectedRunId && run.status === "skipped",
  );
  const visible = listedWorkflowRuns(snapshot.runs, showSkipped || openedSkipped);
  const groups = groupWorkflowRuns(snapshot.workflows, visible.runs, snapshot.questions);
  // What waits on a person first, then what is under way, then the rest, each newest change first.
  const every = workflowRunLists(groups).all;
  const all = allWorkflowRunNodes(groups);
  const projects = [
    ...new Set([
      ...(defaultProjectId === undefined ? [] : [defaultProjectId]),
      ...snapshot.runs.flatMap((run) => (run.studio === undefined ? [] : [run.studio.projectId])),
    ]),
  ]
    .map((id) => ({ id, title: projectTitles.get(id) ?? id }))
    .sort((left, right) => left.title.localeCompare(right.title));
  const projectId = projects.some((project) => project.id === pickedProject) ? pickedProject : null;
  const choices = workflowRunChoices(groups, visible.runs).filter(
    (choice) => projectId === null || choice.projectId === projectId,
  );
  const choice = choices.find((candidate) => candidate.key === pickedWorkflow) ?? null;
  const scoped = every.filter((node) =>
    workflowRunMatches(node, { projectId, workflow: choice?.key ?? null }),
  );
  const counts = new Map<WorkflowRunFilter, number>([["all", scoped.length]]);
  for (const node of scoped) {
    const bucket = workflowRunBucket(node);
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  const listed =
    status === "all" ? scoped : scoped.filter((node) => workflowRunBucket(node) === status);
  // A run that another invoked is not in the list itself; the one it is part of stands for it.
  const listedFor = (node: WorkflowRunNode | null): string | null => {
    if (node === null) return null;
    const parent = all.find((candidate) => candidate.run.runId === node.run.parentRunId);
    return parent === undefined ? node.run.runId : listedFor(parent);
  };
  // A run the address names is that run or none: another one's buttons would act on the wrong run.
  // With none named, the run that waits on a person, if the list shows it, else the list's first.
  const waiting = all.find((node) => node.run.runId === defaultWorkflowRunId(groups)) ?? null;
  const shownRunId =
    selectedRunId !== null
      ? (all.find((node) => node.run.runId === selectedRunId)?.run.runId ?? null)
      : waiting !== null && listed.some((node) => node.run.runId === listedFor(waiting))
        ? waiting.run.runId
        : (listed[0]?.run.runId ?? null);
  const shown = all.find((node) => node.run.runId === shownRunId) ?? null;
  const currentRunId = listedFor(shown);
  const openWorkflow = (node: WorkflowRunNode, file: string | null) => {
    const identity = workflowRunIdentity(node.run);
    const target: WorkflowOpenTarget =
      identity.projectId !== null && identity.workflowId !== null
        ? { kind: "visual", projectId: identity.projectId, workflowId: identity.workflowId }
        : { kind: "code", workflow: node.run.workflow, file };
    if (onOpenWorkflow !== undefined) return onOpenWorkflow(target);
    if (target.kind === "visual") {
      return void navigate({
        to: "/studio",
        search: { env: environmentId, project: target.projectId, workflow: target.workflowId },
      });
    }
    if (target.file === null) return onOpenDefinitions();
    void navigate({
      to: "/workflows",
      search: { env: environmentId, run: node.run.runId, definitions: true, file: target.file },
    });
  };
  // A project narrows the list only where some run is in no project or in another.
  const showProjects =
    projects.length > 1 ||
    (projects.length === 1 && snapshot.runs.some((run) => run.studio === undefined));
  const detailHidden = selectedRunId === null ? "hidden md:flex" : "flex";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {problemAlert}
      <div className="flex min-h-0 min-w-0 flex-1">
        {/* Below md there is room for one of the two: the list, or the run picked from it. */}
        <div
          className={cn(
            "min-h-0 w-full shrink-0 flex-col md:w-72 md:border-e",
            selectedRunId === null ? "flex" : "hidden",
            paneOpen ? "xl:flex" : "md:flex",
          )}
        >
          <div className="space-y-2 p-2 pb-1">
            <Select
              value={status}
              onValueChange={(next) => {
                const value = STATUS_ORDER.find((candidate) => candidate === next);
                if (value !== undefined) setStatus(value);
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={gt("Status", {
                  $context: "picker that filters workflow runs by status",
                })}
              >
                <SelectValue>{m(STATUSES[status])}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {STATUS_ORDER.map((value) => (
                  <SelectItem key={value} value={value}>
                    <span className="flex w-full items-center gap-3">
                      <span className="flex-1">{m(STATUSES[value])}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {counts.get(value) ?? 0}
                      </span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {showProjects || choices.length > 1 ? (
              <div className="flex gap-2">
                {showProjects ? (
                  <Select
                    value={projectId ?? EVERY}
                    onValueChange={(value) => setProject(value ?? EVERY)}
                  >
                    <SelectTrigger
                      size="sm"
                      className="min-w-0 flex-1"
                      aria-label={gt("Project", {
                        $context: "picker that filters runs by project",
                      })}
                    >
                      <SelectValue>
                        {projects.find((project) => project.id === projectId)?.title ??
                          gt("All projects")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={EVERY}>
                        <T>All projects</T>
                      </SelectItem>
                      {projects.map((project) => (
                        <SelectItem key={project.id} value={project.id}>
                          {project.title}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : null}
                {choices.length > 1 ? (
                  <Select
                    value={choice?.key ?? EVERY}
                    onValueChange={(value) => setWorkflow(value ?? EVERY)}
                  >
                    <SelectTrigger
                      size="sm"
                      className="min-w-0 flex-1"
                      aria-label={gt("Workflow", {
                        $context: "picker that filters runs by workflow",
                      })}
                    >
                      <SelectValue>
                        {choice === null
                          ? gt("All {count} workflows", { count: choices.length })
                          : choice.name}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={EVERY}>
                        <T>All workflows</T>
                      </SelectItem>
                      {choices.map((candidate) => (
                        <SelectItem key={candidate.key} value={candidate.key}>
                          <span className="flex min-w-0 items-center gap-2">
                            <WorkflowChip name={candidate.name} />
                            <span className="truncate">{candidate.name}</span>
                            {candidate.projectId === null || projectId !== null ? null : (
                              <span className="truncate text-muted-foreground">
                                {projectTitles.get(candidate.projectId) ?? candidate.projectId}
                              </span>
                            )}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : null}
              </div>
            ) : null}
            {choice === null ? null : (
              <p className="px-1 text-xs text-muted-foreground">
                {workflowChoiceTriggerLine(choice, m) ??
                  (choice.projectId === null
                    ? null
                    : gt("Saved in {project}", {
                        project: projectTitles.get(choice.projectId) ?? choice.projectId,
                      }))}
              </p>
            )}
          </div>
          <ScrollArea className="min-h-0 flex-1">
            <nav aria-label={gt("Workflow runs")} className="p-2 pt-1">
              {listed.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                  {choice?.neverRan ? gt("Has not run yet.") : m(NOTHING[status])}
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {listed.map((node) => (
                    <WorkflowRunListItem
                      key={node.run.runId}
                      node={node}
                      projectTitle={
                        node.run.studio === undefined
                          ? null
                          : (projectTitles.get(node.run.studio.projectId) ?? null)
                      }
                      current={node.run.runId === currentRunId}
                      onSelect={onSelect}
                    />
                  ))}
                </ul>
              )}
              {(status === "all" || status === "completed") &&
              visible.skipped > 0 &&
              !openedSkipped ? (
                <div className="flex justify-center pt-2">
                  <Button size="xs" variant="ghost" onClick={() => setShowSkipped(!showSkipped)}>
                    {showSkipped
                      ? gt("Hide skipped")
                      : gt("Show {count} skipped", { count: visible.skipped })}
                  </Button>
                </div>
              ) : null}
            </nav>
          </ScrollArea>
        </div>
        {shown !== null && shown.run.studio !== undefined ? (
          <div className={cn("min-h-0 min-w-0 flex-1 flex-col", detailHidden)}>
            <Suspense
              fallback={
                <p className="p-6 text-sm text-muted-foreground" role="status">
                  <T>Loading the run…</T>
                </p>
              }
            >
              <StudioRunInspector
                key={shown.run.runId}
                environmentId={environmentId}
                node={shown}
                parent={all.find((node) => node.run.runId === shown.run.parentRunId)?.run ?? null}
                shownTab={shownTab}
                onSelect={onSelect}
                onOpenThread={(thread) => onOpenThread(shown.run.runId, thread)}
                onOpenReference={(reference) => onOpenReference(shown.run.runId, reference)}
                onOpenWorkflow={() => openWorkflow(shown, null)}
              />
            </Suspense>
          </div>
        ) : (
          <ScrollArea
            className={cn(
              "@container/feed min-h-0 min-w-0 flex-1",
              selectedRunId === null ? "hidden md:block" : "block",
            )}
          >
            {shown === null ? (
              selectedRunId === null ? null : (
                notHere
              )
            ) : (
              <CodeRunFeed
                key={shown.run.runId}
                environmentId={environmentId}
                node={shown}
                parent={all.find((node) => node.run.runId === shown.run.parentRunId)?.run ?? null}
                shownTab={shownTab}
                onSelect={onSelect}
                onOpenThread={(thread) => onOpenThread(shown.run.runId, thread)}
                onOpenReference={(reference) => onOpenReference(shown.run.runId, reference)}
                onOpenWorkflow={(file) => openWorkflow(shown, file)}
              />
            )}
          </ScrollArea>
        )}
      </div>
    </div>
  );
}

/** A code run's feed, which looks up the file its workflow is in only while it is open. */
function CodeRunFeed({
  onOpenWorkflow,
  ...props
}: Omit<ComponentProps<typeof WorkflowRunFeed>, "onOpenWorkflow"> & {
  readonly onOpenWorkflow: (file: string | null) => void;
}) {
  const definitions = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId: props.environmentId, input: {} }),
  );
  return (
    <WorkflowRunFeed
      {...props}
      onOpenWorkflow={() =>
        onOpenWorkflow(workflowDefinitionFileOf(definitions.data?.files ?? [], props.node.run))
      }
    />
  );
}

/**
 * A run in the thread list's own shape: which workflow and what started it, its state in a word,
 * and what it is at. A visual run says its project, since its title already names its workflow.
 */
function WorkflowRunListItem({
  node,
  projectTitle,
  current,
  onSelect,
}: {
  readonly node: WorkflowRunNode;
  readonly projectTitle: string | null;
  readonly current: boolean;
  readonly onSelect: (runId: string | null) => void;
}) {
  const { run } = node;
  const gt = useGT();
  const m = useMessages();
  const identity = workflowRunIdentity(run);
  const source = workflowRunSource(run);
  const origin =
    identity.projectId === null
      ? identity.name
      : (projectTitle ?? gt("Unknown project", { $context: "a project no longer listed" }));
  return (
    <li>
      <button
        type="button"
        aria-current={current ? "true" : undefined}
        className={cn(
          "flex w-full cursor-pointer flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none focus-visible:ring-inset",
          current ? "bg-accent" : "hover:bg-accent/50",
        )}
        onClick={() => onSelect(run.runId)}
      >
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <WorkflowChip name={identity.name} />
          <span className="min-w-0 flex-1 truncate">
            {source === null ? origin : `${origin} · ${workflowRunSourceLabel(source, m)}`}
          </span>
          <WorkflowStateWord node={node} />
        </span>
        <span className="truncate text-sm text-foreground">{run.title}</span>
        <span className="flex min-w-0 gap-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{workflowRunNow(node, m)}</span>
          <span className="shrink-0">
            <RelativeLabel value={run.updatedAt} />
          </span>
        </span>
      </button>
    </li>
  );
}
