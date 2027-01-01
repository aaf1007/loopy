import type {
  ModelSelection,
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProviderThread,
  ThreadTokenUsageSnapshot,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import type { ProviderAdapterV2SessionRuntime } from "@t3tools/provider-core/server/ProviderAdapter";
import {
  contextUsageForHandoff,
  handoffBudget,
  handoffContextWindow,
} from "@t3tools/provider-core/server/handoffBudget";
import * as DateTime from "effect/DateTime";

export function needsFreshSession(input: {
  provider: OrchestrationV2ProviderThread;
  measured?: { usage: ThreadTokenUsageSnapshot; reportedAt: string } | undefined;
  startedAt: DateTime.Utc;
  model: {
    previous: ModelSelection;
    target: ModelSelection;
    session?:
      | Pick<ProviderAdapterV2SessionRuntime, "getModelContextWindow" | "canReuseContextUsage">
      | undefined;
    cwd: string | null;
  };
  footprint: { bytes: number; attachments: number; compactedAt: string | null };
  upcoming?: Pick<OrchestrationV2ConversationMessage, "text" | "attachments"> | undefined;
}) {
  const { provider, measured, footprint, upcoming, model } = input;
  const { previous, target, session } = model;
  // Switching providers uses the destination adapter's own history transfer.
  if (target.instanceId !== provider.providerInstanceId) return false;
  const usage = { ...provider.contextUsage, ...measured?.usage };
  const reported = measured
    ? Date.parse(measured.reportedAt)
    : DateTime.toEpochMillis(provider.updatedAt);
  const validFrom = Math.max(
    DateTime.toEpochMillis(input.startedAt),
    footprint.compactedAt ? Date.parse(footprint.compactedAt) : 0,
  );
  // A compaction or an unreported turn makes the old count stale, not the model's window.
  const usedTokens =
    reported >= validFrom && usage.usedTokens !== undefined
      ? usage.usedTokens
      : Math.ceil(footprint.bytes / 3) + 8192 * footprint.attachments;
  if (!usedTokens) return false;
  const modelWindow = session?.getModelContextWindow?.(target, model.cwd);
  const sameSelection = modelSelectionsEqual(previous, target);
  const telemetry = {
    previousUsage: { ...usage, usedTokens },
    reuseTelemetry: sameSelection || session?.canReuseContextUsage?.(previous, target) === true,
    knownModelWindow: modelWindow,
  };
  const contextUsage = contextUsageForHandoff({
    ...telemetry,
    sameNativeThread: true,
    sameSelection,
  });
  return (
    handoffBudget({
      tokenCap: 1,
      modelContextWindow: handoffContextWindow(telemetry),
      providerThread: { ...provider, contextUsage },
      userText: upcoming?.text ?? "",
      attachments: upcoming?.attachments ?? [],
      nativeContextEstimate: 0,
    }) === 0
  );
}
