import { useAtomValue } from "@effect/atom-react";
import {
  ProjectCheck,
  supportsRepair,
  type BotSummary,
  type EnvironmentId,
  type FixOrigin,
  type ModelSelection,
  type ProjectId,
  type RepairItem,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useState } from "react";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { uploadReviewImage } from "~/lib/attachmentUploadQueue";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironment } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../ui/select";
import { BotModelPicker } from "./BotProfileFields";
import { requestFix } from "./usePrivateFix";
import { useRepairAction } from "./useProjectRepairs";

const validCheck = Schema.is(ProjectCheck);
function CheckFields({
  check,
  onChange,
}: {
  check: ProjectCheck | null;
  onChange: (next: ProjectCheck | null) => void;
}) {
  const gt = useGT();
  const includes = gt("Must contain");
  const excludes = gt("Must not contain");
  return (
    <>
      <label className="flex items-center gap-2">
        <Checkbox
          checked={!!check}
          onCheckedChange={(value) =>
            onChange(value ? { path: "", expectation: "contains", text: "" } : null)
          }
        />
        {gt("Check a file")}
      </label>
      {check && (
        <div className="grid min-w-0 gap-2">
          <Input
            aria-label={gt("File path")}
            placeholder="src/cart.ts"
            value={check.path}
            maxLength={384}
            onChange={(event) => onChange({ ...check, path: event.target.value })}
          />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Select
              value={check.expectation}
              onValueChange={(value) => {
                if (value) onChange({ ...check, expectation: value });
              }}
            >
              <SelectTrigger size="sm" aria-label={gt("File condition")}>
                <SelectValue>{check.expectation === "contains" ? includes : excludes}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                <SelectItem value="contains">{includes}</SelectItem>
                <SelectItem value="excludes">{excludes}</SelectItem>
              </SelectPopup>
            </Select>
            <Input
              className="min-w-32 flex-1"
              aria-label={gt("Exact text")}
              placeholder={gt("Exact text")}
              value={check.text}
              maxLength={240}
              onChange={(event) => onChange({ ...check, text: event.target.value })}
            />
          </div>
          <p className="text-xs">
            {gt(
              "Match a literal substring in a tracked text file. Use a path relative to the project root.",
            )}
          </p>
        </div>
      )}
    </>
  );
}

export type RepairDefaults = {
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
  const [check, setCheck] = useState<ProjectCheck | null>(null);
  const { submit, pending, error } = useRepairAction(environmentId);
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState(false);
  const existing = defaults.pending;
  const expiry = existing?.phase === "pending" ? Date.parse(existing.expiresAt) : null;
  const expired = useDeadlinePassed(expiry);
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
          {gt("Worker model")} · {worker.modelSelection.instanceId} · {worker.modelSelection.model}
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
