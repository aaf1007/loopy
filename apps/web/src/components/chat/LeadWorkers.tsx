import { useAtomValue } from "@effect/atom-react";
import {
  LEAD_LINK_LIMIT,
  LEAD_TASK_LIMIT,
  type ScopedThreadRef,
  type ThreadLead,
  type ThreadLeadWrite,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { randomUUID } from "~/lib/utils";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useProject, useQuietThreadShell } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { threadLeads } from "~/state/threadLeads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useBots } from "../bots/useBots";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../ui/select";
import { sameReview, workerChoices, workerTasks, type WorkerDraft } from "./LeadWorkers.logic";

type Review = {
  expectedRevision: number;
  change: Extract<ThreadLeadWrite["change"], { type: "approveWorkers" }>;
  labels: string[];
};
const empty = (slot: number) => ({ slot, botId: "", task: "" });

export function LeadWorkers({
  lead,
  threadRef,
  back,
}: {
  lead: ThreadLead;
  threadRef: ScopedThreadRef;
  back: () => void;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const { projectId } = lead;
  const { data, host } = useBots(environmentId);
  const capable = useEnvironment(environmentId)?.serverConfig?.environment.capabilities.leadWorkers;
  const writable = useAtomValue(threadLeads.write.permissionAtom(environmentId));
  const write = useAtomCommand(threadLeads.write, { reportFailure: false });
  const owner = useQuietThreadShell(threadRef);
  const project = useProject({ environmentId, projectId });
  const settings = useEnvironmentSettings(environmentId);
  const snapshots =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const providers = providerInstanceEntriesFor(snapshots, settings, projectId);
  const [drafts, setDrafts] = useState([empty(1), empty(2)]);
  const [review, setReview] = useState<Review | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  if (
    !owner ||
    owner.projectId !== projectId ||
    !project ||
    project.archivedAt ||
    !writable ||
    !capable ||
    lead.completed
  ) {
    return (
      <>
        <p role="alert">{gt("Lead unavailable")}</p>
        <Button size="xs" onClick={back}>
          {gt("Back")}
        </Button>
      </>
    );
  }
  const choices = workerChoices(
    {
      environmentId,
      projectId,
      projectAvailable: true,
      providers,
      provider: providers.find((item) => item.instanceId === owner.modelSelection.instanceId),
    },
    owner.modelSelection,
    data?.bots ?? [],
  );
  const tasks = workerTasks(drafts, choices);
  const slots =
    LEAD_LINK_LIMIT -
    lead.linkedThreadIds.length -
    (lead.workers?.filter((worker) => !worker.threadId).length ?? 0);
  if (
    review &&
    !pending &&
    lead.workers?.some((worker) => worker.requestId === review.change.requestId)
  ) {
    return (
      <Button size="pill" variant="inverse" onClick={back}>
        {gt("View workers")}
      </Button>
    );
  }
  const stale =
    review && (review.expectedRevision !== lead.revision || !sameReview(review.change, tasks));
  const update = (index: number, patch: Partial<WorkerDraft>) =>
    setDrafts((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const prepare = () => {
    if (!tasks || tasks.length > slots) return;
    const labels = drafts.map((draft) => {
      const choice = choices.find((item) => item.id === draft.botId)!;
      const label = [choice.name ?? gt("No bot"), choice.provider, choice.modelName];
      if (choice.tools)
        label.push(
          gt("{count, plural, one {{count} bot tool} other {{count} bot tools}}", {
            count: choice.tools,
          }),
        );
      return label.join(" · ");
    });
    setFailed(false);
    setReview({
      expectedRevision: lead.revision,
      change: { type: "approveWorkers", requestId: randomUUID(), tasks },
      labels,
    });
  };
  const approve = async () => {
    if (!review || stale || pending) return;
    setPending(true);
    const result = await write({
      environmentId,
      input: {
        thread: threadRef,
        projectId,
        expectedRevision: review.expectedRevision,
        change: review.change,
      },
    });
    if (result._tag === "Success") return back();
    setPending(false);
    setFailed(true);
  };
  return (
    <>
      <div>
        <h2 className="text-sm font-medium">
          {review ? gt("Review tasks") : gt("Assign workers")}
        </h2>
        <p className="wrap-anywhere text-xs text-muted-foreground">
          {gt("{project} on {host}", { project: project.title, host })}
        </p>
      </div>
      {review ? (
        <>
          <ol className="space-y-3">
            {review.change.tasks.map((task, i) => (
              <li key={task.task} className="wrap-anywhere text-sm">
                <p>{task.task}</p>
                <p className="text-xs text-muted-foreground">{review.labels[i]}</p>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">
            {gt(
              "Each task starts a supervised chat in a fresh worktree from the project’s local HEAD. Project setup scripts may run. Only the assigned task is sent from this chat.",
            )}
          </p>
          {lead.dailyCheck && (
            <p className="text-xs text-warning-foreground">
              {gt("Changing this Lead ends its daily check.")}
            </p>
          )}
          {!pending && (stale || failed) && (
            <p role="alert" className="text-sm text-destructive">
              {stale
                ? gt("The Lead, bot or model changed. Review the tasks again.")
                : gt(
                    "Launch not confirmed. Check that this Git project and its providers are available. You can retry this approval.",
                  )}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1">
            <Button
              variant="inverse"
              size="pill"
              disabled={pending || !!stale}
              onClick={() => void approve()}
            >
              {pending ? gt("Starting workers…") : gt("Approve once and start")}
            </Button>
            <Button
              variant="ghost-muted"
              size="pill"
              disabled={pending}
              autoFocus
              onClick={() => setReview(null)}
            >
              {gt("Edit tasks")}
            </Button>
            <Button variant="ghost-muted" size="pill" disabled={pending} onClick={back}>
              {gt("Cancel")}
            </Button>
          </div>
        </>
      ) : (
        <>
          {drafts.map((draft, i) => {
            const choice = choices.find((item) => item.id === draft.botId);
            return (
              <div key={draft.slot} className="grid min-w-0 gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>{gt("Task {number}", { number: i + 1 })}</span>
                  <div className="min-w-0 max-w-full">
                    <Select
                      value={draft.botId}
                      onValueChange={(id) => update(i, { botId: id ?? "" })}
                    >
                      <SelectTrigger
                        size="compact"
                        aria-label={gt("Bot for task {number}", { number: i + 1 })}
                      >
                        <SelectValue>
                          {choice ? (choice.name ?? gt("No bot")) : gt("Unavailable")}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        {choices.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.name ?? gt("No bot")} · {option.provider} · {option.modelName}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                </div>
                <Input
                  autoFocus={i === 0}
                  maxLength={LEAD_TASK_LIMIT}
                  aria-label={gt("Task {number}", { number: i + 1 })}
                  placeholder={gt("Describe one short task")}
                  value={draft.task}
                  onValueChange={(task) => update(i, { task })}
                />
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-1">
            <Button
              variant="inverse"
              size="pill"
              disabled={!tasks || tasks.length > slots}
              onClick={prepare}
            >
              {gt("Review tasks")}
            </Button>
            <Button
              variant="ghost-muted"
              size="pill"
              disabled={slots < 3 && drafts.length === 2}
              onClick={() =>
                setDrafts(drafts.length === 2 ? [...drafts, empty(3)] : drafts.slice(0, 2))
              }
            >
              {drafts.length === 2 ? gt("Add third task") : gt("Remove third task")}
            </Button>
            <Button variant="ghost-muted" size="pill" onClick={back}>
              {gt("Cancel")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {slots < drafts.length
              ? gt("Remove some Lead links to make room for these tasks.")
              : !choices.length
                ? gt("No supervised provider is available for this project.")
                : gt(
                    "Give each worker a different task. Choose “No bot” to use this chat’s model.",
                  )}
          </p>
        </>
      )}
    </>
  );
}
