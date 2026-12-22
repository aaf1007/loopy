import { implementationReviewReason } from "@t3tools/client-runtime/state/implementation-review";
import type {
  EnvironmentId,
  ImplementationReviewer,
  ModelSelection,
  OrchestrationV2Subagent,
  ProjectId,
  ProviderInstanceId,
  ServerProvider,
  UnifiedSettings,
} from "@t3tools/contracts";
import {
  implementationReviewDestination,
  implementationReviewerBlocker,
  isImplementationReviewerCurrent,
} from "@t3tools/shared/implementationReview";
import { useMessages } from "gt-react";

import { getTextGenerationModelOptionsByInstance } from "./modelSelection";
import { useTextGenerationTargets } from "./textGenerators";

/**
 * Where a reviewer sends, or sent: its host while that is still its address, and a code that tells
 * any two addresses apart. Never the path, which can hold a credential.
 */
export function implementationReviewDestinationLabel(
  settings: UnifiedSettings,
  reviewer: ImplementationReviewer,
): string | null {
  const { destination } = reviewer;
  if (destination === undefined) return null;
  const code = destination.slice(0, 8);
  const current = implementationReviewDestination(settings, reviewer.instanceId);
  return current?.id === destination ? `${current.host} (${code})` : code;
}

/** The providers that may review, by the same rules the server applies before it shares anything. */
export function useImplementationReviewers(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly settings: UnifiedSettings;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly selection: ImplementationReviewer | null;
  /** The task to review. Without one, only what could never review is left out. */
  readonly task?: Pick<
    OrchestrationV2Subagent,
    "driver" | "providerInstanceId" | "model" | "executedModel"
  >;
}) {
  const m = useMessages();
  const { settings, projectId, selection, task } = input;
  const targets = useTextGenerationTargets({
    environmentId: input.environmentId,
    settings,
    providers: input.providers.filter((provider) => provider.supportsTextGeneration !== false),
    projectId,
    selections: [selection],
  });
  const blocker = (instanceId: ProviderInstanceId, model?: string) =>
    implementationReviewerBlocker({
      settings,
      projectId,
      reviewer: { instanceId, ...(model === undefined ? {} : { model }) },
      ...(task === undefined
        ? {}
        : {
            implementer: {
              driver: task.driver,
              instanceId: task.providerInstanceId,
              model: task.executedModel ?? task.model,
            },
          }),
    });
  const entries = targets.entries.filter(
    (entry) => entry.enabled && entry.isAvailable && blocker(entry.instanceId) === null,
  );
  /** A selection bound to the address its provider has now, which is what choosing it approves. */
  const approve = (chosen: ModelSelection): ImplementationReviewer => {
    const destination = implementationReviewDestination(settings, chosen.instanceId);
    return destination === null ? chosen : { ...chosen, destination: destination.id };
  };
  return {
    entries,
    approve,
    /** The selection as it would be approved now, when it could review but sends somewhere else. */
    moved:
      selection !== null &&
      entries.some((entry) => entry.instanceId === selection.instanceId) &&
      blocker(selection.instanceId, selection.model) === null &&
      !isImplementationReviewerCurrent(settings, selection)
        ? approve(selection)
        : null,
    modelOptions: getTextGenerationModelOptionsByInstance(
      settings,
      targets.providers,
      selection?.instanceId,
      selection?.model,
    ),
    disabledReason: (instanceId: ProviderInstanceId, model: string): string | null => {
      const reason = blocker(instanceId, model);
      return reason === null ? null : implementationReviewReason(reason, m);
    },
  };
}
