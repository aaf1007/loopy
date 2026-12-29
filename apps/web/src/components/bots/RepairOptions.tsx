import { useAtomValue } from "@effect/atom-react";
import {
  type ProjectCheck,
  supportsRepair,
  type BotSummary,
  type EnvironmentId,
  type FixOrigin,
  type ModelSelection,
  type ProjectId,
  type RepairItem,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { uploadReviewImage } from "~/lib/attachmentUploadQueue";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironment } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { CheckFields, validCheck } from "./ProjectFields";
import { SavedCheckPicker } from "./LearnedChecks";
import { BotModelPicker } from "./BotProfileFields";
import { requestFix } from "./usePrivateFix";
import { WorkerProvider } from "./WorkerProvider";
import { useRepairAction } from "./useProjectRepairs";

export type RepairDefaults = {
  check: ProjectCheck | null;
  model: ModelSelection;
  pending: RepairItem["job"] | undefined;
};

export function RepairOptions({
  environmentId,
  projectId,
  origin,
  task,
  image,
  ready,
  worker,
  defaults,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  origin: FixOrigin;
  task: string;
  image: File | null;
  ready: boolean;
  worker: BotSummary | undefined;
  defaults: RepairDefaults;
}) {
  const gt = useGT();
  const host = useEnvironment(environmentId);
  const dev = !!host?.serverConfig?.environment.capabilities.privateFixes;
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const models = providerInstanceEntriesFor(providers, settings, projectId).filter(
    (entry) => entry.enabled && supportsRepair(entry.snapshot, undefined, dev),
  );
  const [chosen, setChosen] = useState<ModelSelection | null>(defaults.model);
  const selected = worker?.modelSelection ?? chosen;
  const available = models.some(
    (entry) =>
      entry.instanceId === selected?.instanceId &&
      supportsRepair(entry.snapshot, selected.model, dev),
  );
  const [check, setCheck] = useState<ProjectCheck | null>(defaults.check);
  const { submit, pending, error } = useRepairAction(environmentId);
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState(false);
  const existing = defaults.pending;
  const expiry = existing?.phase === "pending" ? Date.parse(existing.expiresAt) : null;
  const expired = useDeadlinePassed(expiry);
  const learner = worker?.id ?? (origin.kind === "home" ? origin.id : null);
  const blocked = expiry !== null && !expired;
  const busy = pending || uploading;
  const enabled =
    ready && available && !!task && !busy && !blocked && (!check || validCheck(check));
  const propose = async () => {
    if (!enabled || !projectId || !selected) return;
    setFailed(false);
    let screenshot = null;
    if (image) {
      setUploading(true);
      screenshot = await uploadReviewImage(environmentId, image).catch(() => null);
      setUploading(false);
      if (!screenshot) {
        setFailed(true);
        return;
      }
    }
    const saved = await submit({
      action: "propose",
      request: {
        origin,
        projectId,
        worker: worker ? { id: worker.id, revision: worker.revision } : null,
        modelSelection: selected,
        task,
        screenshot,
        check,
      },
    });
    if (saved) requestFix(null);
  };
  return (
    <>
      {worker?.modelSelection ? (
        <span className="text-xs">
          {gt("Worker model")} ·{" "}
          <WorkerProvider environmentId={environmentId} selection={worker.modelSelection} />
        </span>
      ) : (
        <BotModelPicker
          environmentId={environmentId}
          projectId={projectId}
          selection={available ? selected : null}
          tools={false}
          repairModels={models}
          choose={setChosen}
        />
      )}
      {!available && (
        <p role="status" className="text-xs">
          {gt("Choose a signed-in Codex or Claude model enabled for this project.")}
        </p>
      )}
      <CheckFields check={check} onChange={setCheck} />
      {learner && projectId && (
        <SavedCheckPicker
          environmentId={environmentId}
          botId={learner}
          projectId={projectId}
          value={check}
          onChange={setCheck}
        />
      )}
      <p className="text-xs leading-5">
        {check && gt("Choose a file unchanged since the last commit. The check must fail now.")}{" "}
        {gt(
          "Review saves this report and any screenshot on the host. Only approval starts a worker and shares them with the model.",
        )}
      </p>
      {blocked && <p role="status">{gt("Approve or decline the previous request first.")}</p>}
      {(failed || error) && (
        <p role="alert" className="text-destructive-foreground">
          {failed ? gt("Couldn’t upload the screenshot. Try again or remove it.") : error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="pill" variant="ghost" disabled={busy} onClick={() => requestFix(null)}>
          {gt("Cancel")}
        </Button>
        <Button size="pill" variant="inverse" disabled={!enabled} onClick={() => void propose()}>
          {gt("Review request")}
        </Button>
      </div>
    </>
  );
}
