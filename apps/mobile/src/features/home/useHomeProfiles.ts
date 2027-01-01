import { useAtomValue } from "@effect/atom-react";
import { botGroups } from "@t3tools/client-runtime/bot-jobs";
import {
  AuthOrchestrationOperateScope,
  isCodingAgent,
  type EnvironmentId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { environmentSession, sessionHasScope } from "../../state/session";

import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import type { HomeListFilterMenuEnvironment } from "./home-list-filter-menu";

type Host = Pick<HomeListFilterMenuEnvironment, "environmentId" | "label"> &
  Pick<WorkspaceEnvironment, "connectionState">;

export function useHomeProfiles(
  environments: readonly Host[],
  selected: EnvironmentId | null,
  visible: boolean,
) {
  const profiles = useMemo(
    () =>
      Atom.make((get) => {
        if (!visible) return [];
        const prefs = get(mobilePreferencesAtom);
        const display = AsyncResult.isSuccess(prefs)
          ? (prefs.value.botSidebar ?? "combined")
          : "combined";
        return environments.flatMap(({ environmentId, label, connectionState }) => {
          if (connectionState !== "connected" || (selected && environmentId !== selected))
            return [];
          const config = get(serverEnvironment.configValueAtom(environmentId));
          if (
            !config?.environment.capabilities.bots ||
            !sessionHasScope(
              get(environmentSession.sessionStateAtom(environmentId)),
              AuthOrchestrationOperateScope,
            )
          )
            return [];
          const directory = get(serverEnvironment.botsSubscribe({ environmentId, input: {} }));
          if (!AsyncResult.isSuccess(directory)) return [];
          const { botProjectChats } = config.environment.capabilities;
          const bots = directory.value.bots.filter(
            (bot) =>
              bot.homeThreadId ||
              (bot.enabled &&
                ((botProjectChats && isCodingAgent(bot)) ||
                  (config.scratchWorkspaceRoot && bot.kind !== "coding"))),
          );
          const groups = botGroups(bots, display).filter((group) => group.bots.length > 0);
          if (!groups.length) return [];
          return [
            {
              environmentId,
              label: environments.length > 1 && !selected ? label : undefined,
              groups,
            },
          ];
        });
      }),
    [environments, selected, visible],
  );
  return useAtomValue(profiles);
}

export type HomeProfiles = ReturnType<typeof useHomeProfiles>[number];
