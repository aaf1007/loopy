import { listStudioChoices, studioThreadRun } from "@t3tools/client-runtime/workflows";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ThreadId,
  selectedStudioId,
  type ScopedProjectRef,
  type StudioSummary,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, ChevronDownIcon, WorkflowIcon } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { useStudioChoice } from "./useStudioChoice";

const Question = lazy(() =>
  import("../workflows/WorkflowRunFeed").then((module) => ({
    default: module.WorkflowQuestionCard,
  })),
);
const StateWord = lazy(() =>
  import("../workflows/WorkflowRunFeed").then((module) => ({ default: module.WorkflowStateWord })),
);
type Props = { project: ScopedProjectRef; threadId: ThreadId; enabled: boolean };

export function StudioThreadChoice({ project, threadId, enabled }: Props) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, projectId } = project;
  const { prefs, error, allowed, saving, save, clear } = useStudioChoice(project, threadId);
  const [items, setItems] = useState<readonly StudioSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const list = useAtomCommand(serverEnvironment.studioList, { reportFailure: false });
  const request = useRef(0);
  async function load() {
    clear();
    setFailed(false);
    setItems(null);
    const id = ++request.current;
    const options = await listStudioChoices(async (after) => {
      const page = await list({ environmentId, input: { projectId, ...(after ? { after } : {}) } });
      return id === request.current && page._tag === "Success" ? page.value : null;
    });
    if (id !== request.current) return;
    setFailed(!options);
    setItems(options);
  }
  const selected = prefs && selectedStudioId(prefs);
  const current = prefs?.effective;
  const visible =
    !!prefs &&
    (prefs.hasWorkflows || !!selected || prefs.hasRuns || prefs.choice.type !== "default");
  const live = useEnvironmentQuery(
    visible && enabled && (selected || prefs?.hasRuns)
      ? serverEnvironment.workflowsLive({
          environmentId,
          input: { studioThread: { projectId, threadId } },
        })
      : null,
  );
  if (!visible) return null;
  const node = studioThreadRun(live.data, { projectId, threadId });
  const run = node?.run;
  const question = node?.questions[0];
  const unavailable = !!selected && (!current || current.archived);
  const label = unavailable
    ? gt("Workflow unavailable")
    : (current?.name ?? (prefs.choice.type === "none" ? gt("No workflow") : gt("Workflow")));
  const inherited = gt("Use project default");
  const editable = current && !current.archived ? current : undefined;
  const open = editable ? gt("Edit workflow") : gt("Open workflows");
  const search = { env: environmentId, project: projectId };
  return (
    <div className="min-w-0 text-xs" data-studio-thread={threadId}>
      {question && (
        <div className="mb-2 max-h-[36vh] overflow-y-auto overscroll-contain">
          <Suspense fallback={null}>
            <Question
              key={question.runId + question.name}
              environmentId={environmentId}
              question={question}
              inline
              onOpenThread={(target) =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: buildThreadRouteParams(
                    scopeThreadRef(
                      target.environmentId
                        ? EnvironmentId.make(target.environmentId)
                        : environmentId,
                      ThreadId.make(target.threadId),
                    ),
                  ),
                })
              }
            />
          </Suspense>
        </div>
      )}
      <div className="flex min-w-0 items-center gap-1 pb-1">
        <Menu
          onOpenChange={(value) => {
            if (value) void load();
            else request.current++;
          }}
        >
          <MenuTrigger
            render={
              <Button
                size="xs"
                variant="ghost"
                disabled={saving}
                className="min-w-0 shrink"
                aria-label={gt("Choose workflow")}
                title={label}
              />
            }
          >
            <WorkflowIcon />
            <span className={unavailable ? "truncate text-destructive-foreground" : "truncate"}>
              {label}
            </span>
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="start" side="top" className="max-w-[min(22rem,85vw)]">
            <MenuItem disabled={!allowed} onClick={() => void save({ type: "default" })}>
              {inherited}
              {prefs.choice.type === "default" && <CheckIcon className="ml-auto" />}
            </MenuItem>
            <MenuItem disabled={!allowed} onClick={() => void save({ type: "none" })}>
              {gt("No workflow")}
              {prefs.choice.type === "none" && <CheckIcon className="ml-auto" />}
            </MenuItem>
            <MenuSeparator />
            {failed ? (
              <MenuItem onClick={() => void load()}>{gt("Retry")}</MenuItem>
            ) : !items ? (
              <MenuItem disabled>{gt("Loading…")}</MenuItem>
            ) : (
              items.map((item) => (
                <MenuItem
                  disabled={!allowed || !enabled}
                  key={item.id}
                  onClick={() => void save({ type: "workflow", id: item.id })}
                >
                  <span className="truncate">{item.name}</span>
                  {prefs.choice.type === "workflow" && prefs.choice.id === item.id && (
                    <CheckIcon className="ml-auto" />
                  )}
                </MenuItem>
              ))
            )}
            {!enabled && (
              <MenuItem onClick={() => void navigate({ to: "/settings/labs" })}>
                {gt("Open Labs")}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem
              onClick={() =>
                void (editable
                  ? navigate({ to: "/studio", search: { ...search, workflow: editable.id } })
                  : navigate({ to: "/workflows", search }))
              }
            >
              <ArrowUpRightIcon />
              {open}
            </MenuItem>
          </MenuPopup>
        </Menu>
        {selected && prefs.choice.type === "default" && (
          <span className="hidden shrink-0 text-muted-foreground sm:inline">
            {gt("Project default")}
          </span>
        )}
        {node && run?.studio && (
          <Link
            className="ml-auto flex min-w-0 items-center gap-1.5 text-muted-foreground hover:text-foreground"
            to="/studio"
            search={{ ...search, workflow: run.studio.workflowId, run: run.runId }}
            aria-label={gt("View workflow run")}
          >
            <span className="truncate">{run.title}</span>
            <Suspense fallback={null}>
              <StateWord node={node} />
            </Suspense>
            <ArrowUpRightIcon className="size-3.5 shrink-0" />
          </Link>
        )}
      </div>
      {(error || (selected && !enabled)) && (
        <p className="pb-1 text-destructive-foreground" role="alert">
          {error ?? gt("Enable Workflows on this server to run saved graphs.")}
        </p>
      )}
    </div>
  );
}
