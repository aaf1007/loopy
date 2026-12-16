import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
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

export function useBots(environmentId: EnvironmentId) {
  const available = useServerConfigs().get(environmentId)?.environment.capabilities.bots === true;
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const manage = useAtomValue(serverEnvironment.botsWrite.permissionAtom(environmentId));
  const query = useEnvironmentQuery(
    available && operate ? serverEnvironment.botsSubscribe({ environmentId, input: {} }) : null,
  );
  return { ...query, available: available && operate, manage: available && operate && manage };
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

export function useBotChat(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  const handleNewThread = useNewThreadHandler();
  const { openScratchProject } = useScratchProject();
  return async (
    bot: Pick<BotSummary, "id" | "homeThreadId" | "modelSelection">,
    destination: "home" | "chat",
  ) => {
    const home = destination === "home";
    if (home && bot.homeThreadId) {
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, bot.homeThreadId)),
      });
      return;
    }
    if (home) {
      const existing = Object.entries(
        useComposerDraftStore.getState().draftThreadsByThreadKey,
      ).find(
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
    }
    const project = await openScratchProject(environmentId);
    if (project) {
      await handleNewThread(scopeProjectRef(environmentId, project.id), {
        bot: { id: bot.id, home },
        botModel: bot.modelSelection,
        envMode: "local",
        worktreePath: null,
        branch: null,
        startFromOrigin: false,
      });
    }
  };
}
