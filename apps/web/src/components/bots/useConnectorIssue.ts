import { useAtomValue } from "@effect/atom-react";
import { type BotSummary, type ScopedThreadRef, supportsBotConnectors } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import {
  providerInstanceEntriesFor,
  resolveSelectableProviderInstanceEntry,
} from "~/providerInstances";
import { useQuietThreadShell } from "~/state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { botProviderReady } from "./botAvailability";

export function useConnectorIssue(ref: ScopedThreadRef, bot: BotSummary | undefined) {
  const gt = useGT();
  const shell = useQuietThreadShell(ref);
  const draft = useComposerDraftStore((store) => (shell ? null : store.getDraftSessionByRef(ref)));
  const selection = useComposerDraftStore((store) => {
    const edits = store.getComposerDraft(ref);
    return !shell || edits?.modelSelectionExplicit ? edits?.activeProvider : null;
  });
  const settings = useEnvironmentSettings(ref.environmentId);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(ref.environmentId));
  const chat = shell ?? draft;
  if (chat?.bot?.connectorAccess === "none" || chat?.bot?.leadId)
    return gt("Connected apps are off for this task.");
  const instances = providerInstanceEntriesFor(
    providers ?? EMPTY_SERVER_PROVIDERS,
    settings,
    chat?.projectId ?? null,
  );
  const id =
    selection ??
    shell?.runtime?.providerInstanceId ??
    shell?.providerInstanceId ??
    bot?.modelSelection?.instanceId;
  const provider = id
    ? instances.find((candidate) => candidate.instanceId === id)
    : resolveSelectableProviderInstanceEntry(instances, undefined);
  if (!botProviderReady(provider)) return gt("This provider is not available.");
  return supportsBotConnectors(provider.driverKind)
    ? null
    : gt("Choose Codex or Claude Code to use this bot’s tools.");
}
