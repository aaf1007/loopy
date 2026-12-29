import {
  AuthOrchestrationOperateScope,
  type BotSelection,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";

import { useAtomValue } from "@effect/atom-react";
import { environmentShell } from "../../state/shell";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { useMobileBots } from "../threads/MobileBots";

export function useMobileBotAccess(
  environmentId: EnvironmentId,
  selection: BotSelection,
  threadId: ThreadId | null,
) {
  const config = useEnvironmentServerConfig(environmentId);
  const live = useAtomValue(environmentShell.statusAtom(environmentId)) === "live";
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const connected = live && permitted && config !== null;
  const directory = useMobileBots(environmentId, connected && selection.home === true);
  const bot =
    (directory.isSuccess ? directory.data : null)?.bots.find(
      (row) => row.id === selection.id && row.enabled && row.homeThreadId === threadId,
    ) ?? null;
  const legacy = connected && config.environment.capabilities.bots !== true;
  return {
    current: connected && selection.home === true && (legacy || bot !== null),
    bot: connected ? bot : null,
    scratchWorkspaceRoot: config?.scratchWorkspaceRoot,
  };
}
