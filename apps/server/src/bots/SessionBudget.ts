import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProviderThread,
  ThreadTokenUsageSnapshot,
} from "@t3tools/contracts";
import { handoffBudget } from "@t3tools/provider-core/server/handoffBudget";
import * as DateTime from "effect/DateTime";

export function needsFreshSession(input: {
  provider: OrchestrationV2ProviderThread;
  measured?: { usage: ThreadTokenUsageSnapshot; reportedAt: string } | undefined;
  startedAt: DateTime.Utc;
  modelWindow?: number | undefined;
  footprint: { bytes: number; attachments: number; compactedAt: string | null };
  upcoming?: Pick<OrchestrationV2ConversationMessage, "text" | "attachments"> | undefined;
}) {
  const { provider, measured, footprint, upcoming } = input;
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
  return (
    handoffBudget({
      tokenCap: 1,
      modelContextWindow: input.modelWindow,
      providerThread: { ...provider, contextUsage: { ...usage, usedTokens } },
      userText: upcoming?.text ?? "",
      attachments: upcoming?.attachments ?? [],
      nativeContextEstimate: 0,
    }) === 0
  );
}
