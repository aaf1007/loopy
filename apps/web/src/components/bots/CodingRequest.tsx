import type {
  BotSummary,
  EnvironmentId,
  ModelSelection,
  ProjectId,
  RepairReceipt,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { ChevronDownIcon, LockKeyholeIcon } from "lucide-react";
import { useState } from "react";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { AgentProject, useAgentProject } from "./AgentProject";
import { BotModelPicker } from "./BotProfileFields";
import { WorkerProvider } from "./WorkerProvider";
import { useRepairAction } from "./useProjectRepairs";
import { useRepairModels } from "./useRepairModels";

export function CodingRequest({
  environmentId,
  lead,
  agents,
  initial,
  reviewInInbox,
  close,
}: {
  environmentId: EnvironmentId;
  lead: BotSummary;
  agents: readonly BotSummary[];
  initial?: { projectId: ProjectId | null; task: string };
  reviewInInbox?: ((proposal: Promise<RepairReceipt | false>) => void) | undefined;
  close: () => void;
}) {
  const gt = useGT();
  const [workerId, setWorkerId] = useState(agents[0]?.id);
  const worker = agents.find((agent) => agent.id === workerId);
  const target = useAgentProject(environmentId, initial?.projectId);
  const projectId = target.selected?.id ?? null;
  const [task, setTask] = useState(initial?.task ?? "");
  const { submit, pending, error } = useRepairAction(environmentId);
  const { models, available } = useRepairModels(environmentId, projectId);
  const settings = useEnvironmentSettings(environmentId);
  const fallback = resolveProjectSettings(settings, projectId, target.selected).settings
    .defaultModelSelection;
  const [chosen, choose] = useState<{
    project: typeof projectId;
    selection: ModelSelection | null;
  } | null>(null);
  const [picking, setPicking] = useState(false);
  const model =
    worker?.modelSelection ?? (chosen?.project === projectId ? chosen.selection : fallback);
  const ready = available(model);
  async function propose() {
    if (!worker || !model || !projectId || !ready || pending || !task.trim()) return;
    const proposal = submit({
      action: "propose",
      request: {
        origin: { kind: "home", id: lead.id, revision: lead.revision },
        projectId,
        worker: { id: worker.id, revision: worker.revision },
        modelSelection: model,
        task: task.trim(),
        screenshot: null,
        check: null,
      },
    });
    reviewInInbox?.(proposal);
    if (await proposal) close();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup variant="messenger">
        <DialogTitle>{gt("Ask a coding agent")}</DialogTitle>
        <div className="messenger-dialog-body">
          <div className="flex flex-col gap-3">
            <p className="messenger-note">
              {gt(
                "Share only the task below. This conversation, its private notes and account permissions stay with {name}.",
                { name: lead.name },
              )}
            </p>
            <label className="messenger-field">
              {gt("Coding agent")}
              <Select
                value={workerId ?? ""}
                disabled={pending}
                onValueChange={(id) => {
                  if (id) {
                    setWorkerId(id);
                    choose(null);
                  }
                }}
              >
                <SelectTrigger
                  variant="messenger"
                  size="messenger"
                  className="min-w-0 w-full"
                  aria-label={gt("Coding agent")}
                >
                  <SelectValue>{worker?.name ?? gt("Bot unavailable")}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {agents.map((agent) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agent.name}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>
            <AgentProject target={target} />
            <label className="messenger-field">
              {gt("Task")}
              <textarea
                rows={4}
                maxLength={4000}
                value={task}
                placeholder={gt("Describe the work")}
                disabled={pending}
                onChange={(event) => setTask(event.currentTarget.value)}
              />
            </label>
            {worker && !worker.modelSelection && (picking || !ready) && (
              <BotModelPicker
                environmentId={environmentId}
                projectId={projectId}
                selection={ready ? model : null}
                tools={false}
                repairModels={models}
                messenger
                choose={(selection) => {
                  choose({ project: projectId, selection });
                  setPicking(false);
                }}
              />
            )}
            <p className="messenger-note flex items-center gap-2">
              <LockKeyholeIcon size={14} className="shrink-0" />
              <span>
                {gt("Private working copy")}
                {model && (
                  <>
                    {" "}
                    ·{" "}
                    {worker?.modelSelection ? (
                      <WorkerProvider environmentId={environmentId} selection={model} />
                    ) : (
                      <button
                        type="button"
                        disabled={pending}
                        className="inline-flex cursor-pointer items-center gap-1 hover:underline"
                        onClick={() => setPicking(!picking)}
                      >
                        <WorkerProvider environmentId={environmentId} selection={model} />
                        <ChevronDownIcon size={12} />
                      </button>
                    )}
                  </>
                )}
              </span>
            </p>
            {!ready && (model || !models.length) && (
              <p role="status" className="messenger-note">
                {gt("Choose a signed-in Codex or Claude model enabled for this project.")}
              </p>
            )}
            {error && (
              <p role="alert" className="messenger-note">
                {error}
              </p>
            )}
          </div>
          <div className="messenger-actions">
            <button type="button" disabled={pending} onClick={close}>
              {gt("Cancel")}
            </button>
            <button
              type="button"
              className="messenger-solid"
              disabled={!ready || !worker || !projectId || !task.trim() || pending}
              onClick={() => void propose()}
            >
              {gt("Review request")}
            </button>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
