import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  clampManagedRuntimeMode,
  ISSUE_QUEUE_INSTRUCTIONS_MAX_CHARS,
  ISSUE_QUEUE_MAX_RUNNING,
  IssueQueueId,
  type ModelSelection,
  type RuntimeMode,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { WorktreeBaseBranchPicker } from "~/components/WorktreeBaseBranchPicker";
import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import {
  resolveCompatibleRuntimeMode,
  resolveRuntimeModeOptions,
} from "~/components/chat/runtimeModeConfig";
import { missingModel, useStudioModels } from "~/components/studio/StudioModels";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { m } from "~/i18n/messages";
import { randomUUID } from "~/lib/utils";
import { useProject, useServerConfigs } from "~/state/entities";
import { issueEnvironment } from "~/state/issues";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import { readableFailure } from "../../pullRequest/pullRequestDetail.logic";
import { IssueQueueGraph } from "./IssueQueueGraph";
import { queuePreviewInput, queueProblemText, type QueueLinks } from "./issueQueue.logic";

const RUNNING_CHOICES = Array.from({ length: ISSUE_QUEUE_MAX_RUNNING }, (_, index) => index + 1);

/** Shows what would start and in which order. Nothing is saved or launched before Start. */
export function IssueQueueDialog({
  issues,
  onClose,
  onStarted,
}: {
  issues: readonly [EnvironmentIssueEntry, ...EnvironmentIssueEntry[]];
  onClose: () => void;
  onStarted: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { environmentId, projectId, scope } = issues[0];
  const project = useProject({ environmentId, projectId });
  const projectSettings = resolveProjectSettings(
    useEnvironmentSettings(environmentId),
    projectId,
  ).settings;
  const managedPolicy = useServerConfigs().get(environmentId)?.managedPolicy;
  const canStart = useAtomValue(issueEnvironment.startQueue.permissionAtom(environmentId));
  const catalog = useStudioModels(environmentId, projectId).steps;
  const startQueue = useAtomCommand(issueEnvironment.startQueue, { reportFailure: false });

  // Kept for the dialog's life, so Start pressed again after a lost reply is the same queue.
  const [queueId] = useState(() => IssueQueueId.make(randomUUID()));
  const [links, setLinks] = useState<QueueLinks>({});
  const [chosenBase, setChosenBase] = useState<string | null>(null);
  const [chosenModel, setChosenModel] = useState<ModelSelection | null>(null);
  const [chosenMode, setChosenMode] = useState<RuntimeMode | null>(null);
  const [maxRunning, setMaxRunning] = useState(2);
  const [instructions, setInstructions] = useState("");
  const [starting, setStarting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const input = queuePreviewInput(issues, links, chosenBase)!;
  const review = useEnvironmentQuery(issueEnvironment.queuePreview({ environmentId, input }));
  // An edit asks again; what was shown stays until the answer, so the list does not jump.
  const [shown, setShown] = useState(review.data);
  if (review.data !== null && review.data !== shown) setShown(review.data);
  const current = review.isPending || review.error !== null ? null : review.data;

  const model = chosenModel ?? projectSettings.defaultModelSelection;
  const provider = catalog.entries.find((entry) => entry.instanceId === model?.instanceId);
  const usableModel = model !== null && !missingModel(catalog, model) ? model : null;
  const compatible = resolveCompatibleRuntimeMode(
    chosenMode ?? projectSettings.defaultRuntimeMode,
    provider?.snapshot.supportedRuntimeModes,
  );
  const runtimeMode = clampManagedRuntimeMode(managedPolicy, compatible.mode, compatible.modes);
  const modes = resolveRuntimeModeOptions(compatible.modes, managedPolicy, resolve);
  const ready =
    canStart &&
    !starting &&
    current !== null &&
    current.problems.length === 0 &&
    usableModel !== null &&
    runtimeMode !== undefined;

  const start = async () => {
    if (!ready) return;
    setStarting(true);
    setFailure(null);
    const result = await startQueue({
      environmentId,
      input: {
        ...input,
        queueId,
        // As it was asked for: `upstream/main` answers as `main`, which may name another remote.
        baseBranch: input.baseBranch ?? current.baseBranch,
        fingerprint: current.fingerprint,
        maxRunning,
        modelSelection: usableModel,
        runtimeMode,
        instructions: instructions.trim(),
      },
    });
    setStarting(false);
    if (result._tag === "Success") {
      onStarted();
      return;
    }
    setFailure(
      readableFailure(squashAtomCommandFailure(result), m(msg("The queue could not be started."))),
    );
    review.refresh();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !starting) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Review issue queue</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Each issue gets its own thread and worktree. An issue that waits for others starts
              once the pull requests that close them are merged and their commits are in the base
              branch. You decide what is pushed and merged.
            </T>
          </DialogDescription>
          {failure === null ? null : (
            <div className="max-h-[20dvh] overflow-auto">
              <Alert variant="error">
                <AlertDescription>{failure}</AlertDescription>
              </Alert>
            </div>
          )}
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-5" aria-busy={review.isPending}>
            {shown === null ? (
              review.error === null ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner className="size-4" />
                  <T>Reading issues and their links…</T>
                </p>
              ) : null
            ) : (
              <IssueQueueGraph
                preview={shown}
                scope={scope}
                disabled={review.isPending || starting}
                onChangeLinks={(key, waitsFor) => setLinks({ ...links, [key]: waitsFor })}
              />
            )}
            {review.error === null ? null : (
              <Alert variant="error">
                <AlertDescription>
                  <span>{review.error}</span>
                  <Button size="xs" variant="outline" onClick={review.refresh}>
                    <T>Retry</T>
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {current !== null && current.problems.length > 0 ? (
              <Alert variant="warning">
                <AlertDescription>
                  <ul className="flex flex-col gap-1">
                    {current.problems.map((problem) => {
                      const text = queueProblemText(problem, scope, resolve);
                      return <li key={text}>{text}</li>;
                    })}
                  </ul>
                </AlertDescription>
              </Alert>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor="issue-queue-base">
                  <T>Base branch</T>
                </Label>
                <WorktreeBaseBranchPicker
                  id="issue-queue-base"
                  environmentId={environmentId}
                  cwd={project?.workspaceRoot ?? null}
                  value={chosenBase ?? shown?.baseBranch ?? ""}
                  onValueChange={setChosenBase}
                  startFromOrigin
                  disabled={starting}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor="issue-queue-running">
                  <T>Run at the same time</T>
                </Label>
                <Select
                  value={maxRunning}
                  onValueChange={(value) => {
                    if (value !== null) setMaxRunning(value);
                  }}
                  disabled={starting}
                >
                  <SelectTrigger size="sm" id="issue-queue-running">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {RUNNING_CHOICES.map((count) => (
                      <SelectItem key={count} value={count}>
                        {count}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                <span className="text-sm font-medium">
                  <T context="AI model">Model</T>
                </span>
                {catalog.entries[0] === undefined ? (
                  <p className="text-sm text-muted-foreground">
                    <T>No provider is ready for this project.</T>
                  </p>
                ) : (
                  <ProviderModelPicker
                    environmentId={environmentId}
                    activeInstanceId={usableModel?.instanceId ?? catalog.entries[0].instanceId}
                    model={usableModel?.model ?? ""}
                    lockedProvider={null}
                    instanceEntries={catalog.entries}
                    modelOptionsByInstance={catalog.options(usableModel ?? undefined)}
                    isComposerOwned={false}
                    disabled={starting}
                    triggerAriaLabel={gt("Model for every issue")}
                    {...(usableModel === null ? { triggerLabel: gt("Choose a model") } : {})}
                    onInstanceModelChange={(instanceId, next) =>
                      setChosenModel({ instanceId, model: next })
                    }
                  />
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor="issue-queue-permissions">
                  <T>Permissions</T>
                </Label>
                <Select
                  value={runtimeMode ?? null}
                  onValueChange={(value) => {
                    if (value !== null) setChosenMode(value);
                  }}
                  disabled={starting}
                >
                  <SelectTrigger size="sm" id="issue-queue-permissions">
                    <SelectValue>
                      {modes.find((option) => option.mode === runtimeMode)?.label ??
                        gt("Not allowed")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {modes.map((option) => (
                      <SelectItem
                        key={option.mode}
                        value={option.mode}
                        disabled={option.disabledReason !== undefined}
                      >
                        <div className="grid gap-0.5">
                          <span>{option.label}</span>
                          <span className="text-xs text-muted-foreground">
                            {option.disabledReason ?? option.description}
                          </span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="issue-queue-instructions">
                <T>Instructions for every issue (optional)</T>
              </Label>
              <Textarea
                id="issue-queue-instructions"
                size="sm"
                value={instructions}
                maxLength={ISSUE_QUEUE_INSTRUCTIONS_MAX_CHARS}
                disabled={starting}
                onChange={(event) => setInstructions(event.target.value)}
              />
            </div>
            {canStart ? null : (
              <p className="text-sm text-muted-foreground">
                <T>This connection cannot start threads.</T>
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={starting} />}>
            <T>Cancel</T>
          </DialogClose>
          <Button disabled={!ready} onClick={() => void start()}>
            {starting
              ? gt("Starting…")
              : gt("{count, plural, one {Start {count} issue} other {Start {count} issues}}", {
                  count: issues.length,
                })}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
