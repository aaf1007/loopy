import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type BotSelection,
  type BotSummary,
  type BotWrite,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useScratchProject } from "~/hooks/useScratchProject";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

export function useBots(environmentId: EnvironmentId, enabled = true) {
  const available = useServerConfigs().get(environmentId)?.environment.capabilities.bots === true;
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const manage = useAtomValue(serverEnvironment.botsWrite.permissionAtom(environmentId));
  const query = useEnvironmentQuery(
    enabled && available && operate
      ? serverEnvironment.botsSubscribe({ environmentId, input: {} })
      : null,
  );
  return { ...query, available: available && operate, manage: available && operate && manage };
}

/** The bot whose Home `selection` names, once the bot list has loaded. */
export function useHomeBot(environmentId: EnvironmentId, selection: BotSelection | undefined) {
  const { data } = useBots(environmentId, selection?.home === true);
  if (!selection?.home) return null;
  return data?.bots.find((bot) => bot.id === selection.id) ?? null;
}

export function useBotWrite(environmentId: EnvironmentId) {
  const gt = useGT();
  const write = useAtomCommand(serverEnvironment.botsWrite, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(input: BotWrite) {
    if (saving) return null;
    setSaving(true);
    setError("");
    const result = await write({ environmentId, input });
    setSaving(false);
    if (result._tag === "Success") return result.value;
    const cause = squashAtomCommandFailure(result);
    setError(cause instanceof Error ? cause.message : gt("Could not save changes."));
    return null;
  }
  return { save, saving, error, reset: () => setError("") };
}

export function selectDraftBot(
  draftId: DraftId,
  bot: Pick<BotSummary, "id" | "modelSelection"> | null,
) {
  const store = useComposerDraftStore.getState();
  store.setDraftThreadContext(draftId, {
    bot: bot ? { id: bot.id, home: false } : null,
    environmentSelection: "manual",
  });
  if (bot?.modelSelection) {
    store.setModelSelection(draftId, bot.modelSelection, { replaceOptions: true, explicit: true });
  }
}

/** Opens the bot's Home: its thread, else its unsent Home draft, else a new one. */
export function useOpenBotHome(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  const handleNewThread = useNewThreadHandler();
  const { openScratchProject } = useScratchProject();
  return async (bot: Pick<BotSummary, "id" | "homeThreadId" | "modelSelection">) => {
    if (bot.homeThreadId) {
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, bot.homeThreadId)),
      });
      return;
    }
    const existing = Object.entries(useComposerDraftStore.getState().draftThreadsByThreadKey).find(
      ([, draft]) =>
        !draft.promotedTo &&
        draft.environmentId === environmentId &&
        draft.bot?.home &&
        draft.bot.id === bot.id,
    );
    if (existing) {
      await navigate({ to: "/draft/$draftId", params: { draftId: DraftId.make(existing[0]) } });
      return;
    }
    const project = await openScratchProject(environmentId);
    if (project) {
      await handleNewThread(scopeProjectRef(environmentId, project.id), {
        bot: { id: bot.id, home: true },
        botModel: bot.modelSelection,
        envMode: "local",
        worktreePath: null,
        branch: null,
        startFromOrigin: false,
      });
    }
  };
}
