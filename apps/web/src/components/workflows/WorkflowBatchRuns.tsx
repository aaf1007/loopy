import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { WorkflowRunNode } from "@t3tools/client-runtime/workflows";
import type { EnvironmentId, StudioBatchRef } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { latestBatchRuns } from "./workflowBatch.logic";
import { WorkflowStateWord } from "./WorkflowRunFeed";

export function WorkflowBatchRuns({
  environmentId,
  batch,
  nodes,
  selected,
  onSelect,
}: {
  environmentId: EnvironmentId;
  batch: StudioBatchRef;
  nodes: readonly WorkflowRunNode[];
  selected: WorkflowRunNode;
  onSelect: (runId: string) => void;
}) {
  const gt = useGT();
  const studio = selected.run.studio!;
  const allowed = useAtomValue(serverEnvironment.workflowBatchRetry.permissionAtom(environmentId));
  const retry = useAtomCommand(serverEnvironment.workflowBatchRetry, {
    label: "workflow batch retry",
    reportFailure: false,
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const latest = latestBatchRuns(
    nodes.map((node) => node.run),
    batch.batchId,
  );
  const current = latest.some((run) => run.runId === selected.run.runId);
  const byId = new Map(nodes.map((node) => [node.run.runId, node]));
  async function retryFailed() {
    if (!current || pending || !allowed) return;
    setPending(true);
    setError("");
    const result = await retry({ environmentId, input: { runId: selected.run.runId } });
    setPending(false);
    if (result._tag === "Success") onSelect(result.value);
    else {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt("Could not retry this project."));
    }
  }
  return (
    <section className="shrink-0 border-b px-4 py-2 text-xs" aria-label={gt("Batch destinations")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">
          {batch.target.title} · {batch.target.host}
        </span>
        <Link
          to="/studio"
          search={{ env: environmentId, project: studio.projectId, workflow: studio.workflowId }}
          className="underline underline-offset-2"
        >
          {gt("Source workflow · v{version}", { version: studio.revision })}
        </Link>
        {current &&
        allowed &&
        (selected.run.status === "stopped" || selected.run.status === "paused") ? (
          <Button size="xs" variant="outline" disabled={pending} onClick={() => void retryFailed()}>
            {gt("Retry this project")}
          </Button>
        ) : null}
      </div>
      <details>
        <summary className="mt-1 cursor-pointer text-muted-foreground">
          {gt("{profile} · batch {id} · {count, plural, one {{count} run} other {{count} runs}}", {
            profile: batch.profileName,
            id: batch.batchId.slice(0, 8),
            count: batch.count,
          })}
        </summary>
        <ul className="mt-2 max-h-36 space-y-1 overflow-auto">
          {latest.map((run) => (
            <li key={run.runId}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left hover:bg-accent aria-current:bg-accent"
                aria-current={run.runId === selected.run.runId ? "true" : undefined}
                onClick={() => onSelect(run.runId)}
              >
                <span className="truncate">
                  {run.studio?.batch?.target.title} · {run.studio?.batch?.target.host}
                </span>
                <WorkflowStateWord node={byId.get(run.runId)!} />
              </button>
            </li>
          ))}
        </ul>
        {latest.length < batch.count ? (
          <p>{gt("Some destinations are outside the recent runs list.")}</p>
        ) : null}
      </details>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
