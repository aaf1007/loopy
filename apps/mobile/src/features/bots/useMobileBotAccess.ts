import {
  AuthOrchestrationOperateScope,
  type BotSelection,
  type EnvironmentId,
  type ThreadId,
  type ProjectId,
} from "@t3tools/contracts";

import {
  activeLaunchBot,
  launchSourceBot,
} from "@t3tools/client-runtime/state/home-launch-approval";
import { useAtomValue } from "@effect/atom-react";
import { environmentShell } from "../../state/shell";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { useMobileBots } from "../threads/MobileBots";

export function useMobileBotAccess(
  environmentId: EnvironmentId,
  selection: BotSelection,
  threadId: ThreadId | null,
  projectId?: ProjectId,
) {
  const config = useEnvironmentServerConfig(environmentId);
  const live = useAtomValue(environmentShell.statusAtom(environmentId)) === "live";
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const connected = live && permitted && config !== null;
  const source = launchSourceBot({ id: threadId, projectId, bot: selection });
  const directory = useMobileBots(environmentId, connected && !!source);
  const bot = activeLaunchBot(
    connected && directory.isSuccess && !directory.error ? directory.data : null,
    source,
    threadId,
  );
  const legacy = connected && config.environment.capabilities.bots !== true;
  return {
    current: connected && !!source && ((source.home && legacy) || bot !== null),
    bot,
    scratchWorkspaceRoot: config?.scratchWorkspaceRoot,
  };
}
