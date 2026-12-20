import { useAtomValue } from "@effect/atom-react";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { ProjectProfile } from "@t3tools/client-runtime/state/project-profiles";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type WorkflowBatchPreview } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { useClientSettings } from "~/hooks/useSettings";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { randomUUID } from "~/lib/utils";
import { createSidebarProjectScopeResolver } from "~/sidebarProjectGrouping";
import { useProjects, useServerConfigs } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentsWithScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { batchCandidates, type BatchCandidate } from "./workflowBatch.logic";
import { workflowLibraryProjectKey, type WorkflowLibraryRow } from "./workflowLibrary.logic";

interface Preview {
  profile: ProjectProfile;
  candidates: readonly BatchCandidate[];
  checked: WorkflowBatchPreview;
}

export function WorkflowBatchDialog({
  row: { project, summary },
  profiles,
  onClose,
}: {
  row: WorkflowLibraryRow;
  profiles: readonly ProjectProfile[];
  onClose: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, projectId } = project;
  const source = { environmentId, projectId, id: summary.id, revision: summary.revision };
  const groups = useSidebarProjectGroups();
  const projects = useProjects();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const identities = useEnvironmentIdentities();
  const configs = useServerConfigs();
  const allowed = useEnvironmentsWithScope(identities, AuthOrchestrationOperateScope);
  const usable = new Set(
    connectedEnvironmentIds.filter(
      (id) => allowed.has(id) && configs.get(id)?.settings.workflowsEnabled === true,
    ),
  );
  const canRun =
    useAtomValue(serverEnvironment.workflowBatchStart.permissionAtom(environmentId)) &&
    usable.has(environmentId);
  const preview = useAtomCommand(serverEnvironment.workflowBatchPreview, { reportFailure: false });
  const start = useAtomCommand(serverEnvironment.workflowBatchStart, { reportFailure: false });
  const [profileId, choose] = useState("");
  const [review, setReview] = useState<Preview | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const submission = useRef<{ key: string; batchId: string } | null>(null);

  async function selectProfile(id: string) {
    const profile = profiles.find((item) => item.id === id);
    if (busy || !profile) return;
    const current = ++generation.current;
    choose(id);
    setReview(null);
    setRemoved(new Set());
    setError("");
    const resolve = createSidebarProjectScopeResolver({
      groups,
      projects,
      settings,
      connectedEnvironmentIds,
      canClearMissingScope: false,
    });
    const candidates = batchCandidates(resolve({ kind: "profile", profile }), groups, usable);
    const targets = candidates.flatMap((item) => (item.target ? [item.target] : []));
    const checked: Array<WorkflowBatchPreview[number]> = [];
    for (let offset = 0; offset < targets.length; offset += 100) {
      const result = await preview({
        environmentId,
        input: { ...source, targets: targets.slice(offset, offset + 100) },
      });
      if (current !== generation.current) return;
      if (result._tag !== "Success") {
        const failure = squashAtomCommandFailure(result);
        setError(
          failure instanceof Error ? failure.message : gt("Could not check the destinations."),
        );
        return;
      }
      checked.push(...result.value);
    }
    setReview({ profile, candidates, checked });
  }

  const checked = new Map(review?.checked.map((item) => [workflowLibraryProjectKey(item), item]));
  const targets =
    review?.checked.flatMap((item) =>
      item.eligible && !removed.has(workflowLibraryProjectKey(item))
        ? [
            {
              environmentId: item.environmentId,
              projectId: item.projectId,
              workspaceRoot: item.workspaceRoot,
              fingerprint: item.fingerprint,
            },
          ]
        : [],
    ) ?? [];
  const count = targets.length;
  const stale = !canRun || targets.some((target) => !usable.has(target.environmentId));
  const disabled = busy || stale || count === 0 || count > 100 || !request.trim();
  async function launch() {
    if (!review || disabled) return;
    setBusy(true);
    setError("");
    const input = { ...source, profileName: review.profile.name, request: request.trim(), targets };
    const key = JSON.stringify(input);
    const batchId = submission.current?.key === key ? submission.current.batchId : randomUUID();
    submission.current = { key, batchId };
    const result = await start({ environmentId, input: { ...input, batchId } });
    setBusy(false);
    if (result._tag !== "Success") {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt("Could not start the batch."));
      return;
    }
    onClose();
    void navigate({ to: "/workflows", search: { env: environmentId, run: result.value[0]! } });
  }
  const close = () => {
    if (busy) return;
    generation.current++;
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{gt("Run across a profile")}</DialogTitle>
          <DialogDescription>
            {gt("{workflow} · v{version} · {project} on {host}", {
              workflow: summary.name,
              version: summary.revision,
              project: project.title,
              host: project.environmentLabel,
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Select
            value={profileId}
            disabled={busy}
            onValueChange={(value) => {
              if (value) void selectProfile(value);
            }}
          >
            <SelectTrigger aria-label={gt("Choose a profile")}>
              <SelectValue>
                {profiles.find((item) => item.id === profileId)?.name ??
                  review?.profile.name ??
                  gt("Choose a profile")}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {profiles.map((profile) => (
                <SelectItem key={profile.id} value={profile.id}>
                  {profile.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {review ? (
            <div className="space-y-2">
              <h3 className="text-xs font-medium" aria-live="polite">
                {gt("{count, plural, one {{count} run} other {{count} runs}}", { count })}
              </h3>
              <ul className="divide-y rounded-lg border px-3 text-sm">
                {review.candidates.map((candidate) => {
                  const item = checked.get(candidate.key);
                  return (
                    <li key={candidate.key} className="py-2">
                      {item?.eligible ? (
                        <label className="flex items-center gap-3">
                          <Checkbox
                            checked={!removed.has(candidate.key)}
                            disabled={busy}
                            onCheckedChange={(include) => {
                              const next = new Set(removed);
                              if (include) next.delete(candidate.key);
                              else next.add(candidate.key);
                              setRemoved(next);
                            }}
                          />
                          <span className="min-w-0 wrap-anywhere">
                            {candidate.label}
                            <span className="block text-xs text-muted-foreground">
                              {item.workspaceRoot}
                            </span>
                          </span>
                        </label>
                      ) : (
                        <div className="wrap-anywhere text-muted-foreground">
                          {candidate.label}
                          {candidate.workspaceRoot && (
                            <p className="text-xs">{candidate.workspaceRoot}</p>
                          )}
                          <p className="text-xs">
                            {item
                              ? gt("Skipped · {reason}", { reason: item.reason })
                              : gt("Skipped · unavailable or no access")}
                          </p>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {count === 0 ? (
                <p className="text-xs text-muted-foreground">{gt("No projects selected.")}</p>
              ) : null}
              {count > 100 ? (
                <p role="alert">{gt("Select up to 100 projects per batch.")}</p>
              ) : null}
              <Textarea
                placeholder={gt("What should each run do?")}
                aria-label={gt("What should each run do?")}
                maxLength={32000}
                disabled={busy}
                value={request}
                onChange={(event) => setRequest(event.target.value)}
              />
            </div>
          ) : profileId && !error ? (
            <p role="status">{gt("Checking destinations…")}</p>
          ) : null}
          {stale || error ? (
            <p role="alert" className="text-sm text-destructive">
              {error || gt("Access changed. Check the destinations again.")}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {profileId && !busy ? (
            <Button variant="ghost" onClick={() => void selectProfile(profileId)}>
              {gt("Check again")}
            </Button>
          ) : null}
          <Button variant="outline" disabled={busy} onClick={close}>
            {gt("Cancel")}
          </Button>
          <Button disabled={disabled} onClick={() => void launch()}>
            {gt("{count, plural, one {Start {count} run} other {Start {count} runs}}", { count })}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
