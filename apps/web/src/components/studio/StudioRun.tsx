import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { studioStepLocation } from "@t3tools/shared/studio";
import { workflowResultLines, type WorkflowRunNode } from "@t3tools/client-runtime/workflows";
import type {
  EnvironmentId,
  ScopedProjectRef,
  StudioDocument,
  StudioSummary,
  WorkflowRun,
  WorkflowRunDetail,
  WorkflowRunReference,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, HistoryIcon, PlayIcon, WorkflowIcon } from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { isElectron } from "~/env";
import { randomUUID } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Select, SelectTrigger, SelectPopup, SelectItem, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { StudioEditor } from "./StudioEditor";
import type { StepProgress } from "./StudioNode";
import { emptyHistory } from "./studio.logic";
import type { WorkflowThreadTarget } from "../workflows/WorkflowRunFeed";
import type { WorkflowPaneTab } from "../workflows/workflowPane.logic";

const WorkflowRunFeed = lazy(() =>
  import("../workflows/WorkflowRunFeed").then((module) => ({ default: module.WorkflowRunFeed })),
);
const WorkflowStateWord = lazy(() =>
  import("../workflows/WorkflowRunFeed").then((module) => ({ default: module.WorkflowStateWord })),
);

function RunHistory({ project, summary }: { project: ScopedProjectRef; summary: StudioSummary }) {
  const gt = useGT();
  const { environmentId, projectId } = project;
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  if (!live.data) return <p className="text-sm">{live.error ?? gt("Loading…")}</p>;
  const runs = live.data.runs.filter(
    (run) => run.studio?.projectId === projectId && run.studio.workflowId === summary.id,
  );
  return (
    <div className="grid gap-2">
      {!runs.length && (
        <p className="py-4 text-center text-sm text-muted-foreground">{gt("No recent runs")}</p>
      )}
      {runs.map((run) => (
        <Link
          key={run.runId}
          to="/studio"
          search={{ env: environmentId, project: projectId, workflow: summary.id, run: run.runId }}
          className="flex items-center gap-3 rounded-lg border p-3 hover:bg-accent"
        >
          <WorkflowIcon className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">
              {run.title} · v{run.studio?.revision}
            </div>
            <time className="text-xs text-muted-foreground">
              {new Date(run.startedAt).toLocaleString()}
            </time>
          </div>
          <Suspense fallback={null}>
            <WorkflowStateWord
              node={{
                run,
                children: [],
                questions: live.data?.questions.filter((q) => q.runId === run.runId) ?? [],
              }}
            />
          </Suspense>
        </Link>
      ))}
    </div>
  );
}

export function StudioRunActions({
  project,
  summary,
  disabled,
  enabled,
}: {
  project: ScopedProjectRef;
  summary: StudioSummary;
  disabled: boolean;
  enabled: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, projectId } = project;
  const canRun = useAtomValue(serverEnvironment.studioStart.permissionAtom(environmentId));
  const start = useAtomCommand(serverEnvironment.studioStart, { reportFailure: false });
  const [panel, setPanel] = useState<"start" | "history" | null>(null);
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const retry = useRef<{ id: string; request: string; revision: number } | null>(null);
  async function launch() {
    if (disabled || busy || !canRun || !request.trim()) return;
    setBusy(true);
    setError("");
    const revision = summary.revision;
    if (retry.current?.request !== request || retry.current.revision !== revision)
      retry.current = { id: randomUUID(), request, revision };
    const result = await start({
      environmentId,
      input: {
        projectId,
        id: summary.id,
        revision,
        request: request.trim(),
        requestId: retry.current.id,
      },
    });
    setBusy(false);
    if (result._tag === "Success") {
      retry.current = null;
      setRequest("");
      setPanel(null);
      void navigate({
        to: "/studio",
        search: {
          project: projectId,
          env: environmentId,
          workflow: summary.id,
          run: result.value.runId,
        },
      });
    } else {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt("Could not start this workflow."));
    }
  }
  const history = gt("Run history");
  const run = gt("Run workflow");
  return (
    <>
      <div className="ml-auto flex items-center gap-1">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={history}
          title={history}
          onClick={() => setPanel("history")}
        >
          <HistoryIcon />
        </Button>
        {canRun && (
          <Button
            size="sm"
            aria-label={run}
            title={run}
            disabled={disabled}
            onClick={() => {
              setError("");
              setPanel("start");
            }}
          >
            <PlayIcon />
            <span className="hidden sm:inline">{gt("Run")}</span>
          </Button>
        )}
      </div>
      <Dialog
        open={!!panel}
        onOpenChange={(open) => {
          if (!open && !busy) setPanel(null);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{panel === "history" ? history : run}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {!enabled ? (
              <p className="text-sm">
                {gt("Enable Workflows on this server to run saved graphs.")}{" "}
                <Link className="underline" to="/settings/labs">
                  {gt("Open Labs")}
                </Link>
              </p>
            ) : panel === "history" ? (
              <RunHistory project={project} summary={summary} />
            ) : (
              <form
                className="grid gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void launch();
                }}
              >
                <p className="truncate text-sm font-medium">
                  {summary.name} · v{summary.revision}
                </p>
                <label className="grid gap-2 text-sm">
                  {gt("What should this workflow do?")}
                  <Textarea
                    autoFocus
                    disabled={busy}
                    rows={5}
                    maxLength={32000}
                    value={request}
                    onChange={(event) => setRequest(event.target.value)}
                  />
                </label>
                <p className="text-xs text-muted-foreground">
                  {gt(
                    "Agents use this project's model and permissions. The run keeps a copy of linked workflows and guidance.",
                  )}
                </p>
                {error && (
                  <p role="alert" className="text-xs wrap-anywhere text-destructive">
                    {error}
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setPanel(null)}
                  >
                    {gt("Cancel")}
                  </Button>
                  <Button type="submit" disabled={busy || !request.trim() || disabled}>
                    <PlayIcon />
                    {busy ? gt("Starting…") : run}
                  </Button>
                </div>
              </form>
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function useProgress(
  detail: WorkflowRunDetail | null,
  doc: StudioDocument | undefined,
  number: number,
) {
  const gt = useGT();
  const progress = new Map<string, StepProgress>();
  if (!doc || !detail) return progress;
  const { run, steps } = detail;
  for (const step of steps) {
    const trail = studioStepLocation(step.name)?.trail ?? [];
    const address = trail.find((value) => value.startsWith(number + "."));
    if (!address) continue;
    const node = doc.graph.nodes[Number(address.split(".")[1]) - 1];
    if (!node) continue;
    const output = workflowResultLines(step.result)
      .map((line) => [line.label, line.value].filter(Boolean).join(" · "))
      .join("\n");
    const parent = address !== trail.at(-1);
    const active = step.status === "running" || (parent && step === steps.at(-1) && !run.endedAt);
    // A validation can finish normally and still reject the result, by rule or by agent.
    const rejected =
      node.kind === "validation" &&
      (step.result === "Failed" ||
        (typeof step.result === "object" &&
          step.result !== null &&
          "passed" in step.result &&
          step.result.passed === false));
    const state: StepProgress =
      rejected || step.status === "failed" || (active && run.status === "paused")
        ? { tone: "failed", label: gt("Failed"), output: step.detail ?? run.detail ?? output }
        : active && run.endedAt
          ? { tone: "inactive", label: gt("Stopped"), output: run.detail ?? "" }
          : active && step.kind === "ask"
            ? { tone: "waiting", label: gt("Awaiting approval"), output }
            : active
              ? { tone: "active", label: gt("Running"), output }
              : { tone: "complete", label: gt("Completed"), output };
    progress.set(node.id, state);
  }
  return progress;
}

/**
 * A visual run: the graph it started with, lit by how far it got, beside the story of its steps.
 * Without its graph, as when its project is gone, the steps still tell it and its buttons still act.
 */
export function StudioRunInspector({
  environmentId,
  node,
  parent,
  shownTab,
  onSelect,
  onOpenThread,
  onOpenReference,
  onOpenWorkflow,
}: {
  environmentId: EnvironmentId;
  node: WorkflowRunNode;
  parent: WorkflowRun | null;
  shownTab: WorkflowPaneTab | null;
  onSelect: (runId: string | null) => void;
  onOpenThread: (thread: WorkflowThreadTarget) => void;
  onOpenReference: (reference: WorkflowRunReference) => void;
  onOpenWorkflow?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { runId, studio } = node.run;
  const snapshot = useEnvironmentQuery(
    studio === undefined
      ? null
      : serverEnvironment.studioInspect({
          environmentId,
          input: { projectId: studio.projectId, runId },
        }),
  );
  const detail = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  );
  const docs = snapshot.data?.documents ?? [];
  const [id, select] = useState("");
  const doc = docs.find((item) => item.id === id) ?? docs[0];
  const activity = useProgress(detail.data, doc, doc ? docs.indexOf(doc) + 1 : 0);
  const feed = (
    <>
      {snapshot.data ? (
        <details className="border-b px-5 py-3 text-xs">
          <summary className="cursor-pointer truncate text-muted-foreground">
            {gt("Original request")} · {snapshot.data.request}
          </summary>
          <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{snapshot.data.request}</p>
        </details>
      ) : null}
      <Suspense fallback={<p className="p-4 text-sm">{gt("Loading…")}</p>}>
        <WorkflowRunFeed
          environmentId={environmentId}
          node={node}
          parent={parent}
          shownTab={shownTab}
          onSelect={onSelect}
          onOpenThread={onOpenThread}
          onOpenReference={onOpenReference}
          onOpenWorkflow={onOpenWorkflow}
        />
      </Suspense>
    </>
  );
  if (snapshot.error) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <p role="alert" className="border-b px-5 py-3 text-xs text-muted-foreground">
          {gt("The graph this run started with is unavailable.")}{" "}
          <button
            type="button"
            className="cursor-pointer underline underline-offset-2 hover:text-foreground"
            onClick={() => snapshot.refresh()}
          >
            {gt("Retry")}
          </button>
        </p>
        {feed}
      </div>
    );
  }
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col @min-[880px]:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {doc ? (
            <StudioEditor
              key={doc.id}
              history={{ ...emptyHistory, present: doc.graph }}
              readOnly
              write={() => {}}
              processes={{ current: doc.id, items: docs, open: select }}
              execution={{
                activity,
                label: (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {gt("Run snapshot")}
                    </span>
                    {docs.length > 1 ? (
                      <Select
                        value={doc.id}
                        onValueChange={(next) => {
                          if (next) select(next);
                        }}
                      >
                        <SelectTrigger aria-label={gt("Workflow version")}>
                          <SelectValue>
                            {doc.name} · v{doc.revision}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {docs.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              {item.name} · v{item.revision}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    ) : (
                      <span className="truncate text-sm font-medium">
                        {doc.name} · v{doc.revision}
                      </span>
                    )}
                  </div>
                ),
              }}
            />
          ) : (
            <p className="m-auto p-6 text-sm text-muted-foreground" role="status">
              {gt("Loading the graph…")}
            </p>
          )}
        </div>
        <div className="@container h-[55%] shrink-0 overflow-x-hidden overflow-y-auto border-t bg-background @min-[880px]:h-auto @min-[880px]:w-[45%] @min-[880px]:max-w-xl @min-[880px]:border-t-0 @min-[880px]:border-l">
          {feed}
        </div>
      </div>
    </div>
  );
}

export function StudioRunPage({
  project,
  runId,
  header,
}: {
  project: ScopedProjectRef;
  runId: string;
  header: ReactNode;
}) {
  const gt = useGT();
  const { environmentId, projectId } = project;
  const navigate = useNavigate();
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const detail = useEnvironmentQuery(
    serverEnvironment.workflowRun({ environmentId, input: { runId } }),
  );
  const run = live.data?.runs.find((item) => item.runId === runId) ?? detail.data?.run;
  const questions = live.data?.questions.filter((question) => question.runId === runId) ?? [];
  const back = () =>
    void navigate({
      to: "/studio",
      search: { env: environmentId, project: projectId, workflow: run?.studio?.workflowId },
    });
  const error = detail.error ?? live.error;
  const search = { env: environmentId, run: runId };
  return (
    <>
      <WorkspacePageHeader electron={isElectron} className="gap-2 border-b">
        {header}
        <Button size="sm" variant="outline" className="ml-auto" onClick={back}>
          <ArrowLeftIcon />
          {gt("Back to editor")}
        </Button>
      </WorkspacePageHeader>
      {run && run.studio?.projectId === projectId ? (
        <StudioRunInspector
          environmentId={environmentId}
          node={{ run, questions, children: [] }}
          parent={null}
          shownTab={null}
          onSelect={(next) => {
            if (!next) back();
            else void navigate({ to: "/workflows", search: { ...search, run: next } });
          }}
          onOpenThread={(thread) =>
            void navigate({
              to: "/workflows",
              search: {
                ...search,
                pane: [
                  {
                    thread: thread.threadId,
                    ...(thread.environmentId ? { env: thread.environmentId } : {}),
                  },
                ],
              },
            })
          }
          onOpenReference={(reference) =>
            void navigate({
              to: "/workflows",
              search: { ...search, pane: [{ kind: reference.kind, key: reference.key }] },
            })
          }
        />
      ) : (
        <div className="m-auto grid justify-items-center gap-2 p-6 text-sm">
          <p>
            {error ??
              (run ? gt("This run is not part of this project.") : gt("Loading workflow runs…"))}
          </p>
          {error && (
            <Button
              size="sm"
              onClick={() => {
                detail.refresh();
                live.refresh();
              }}
            >
              {gt("Retry")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
