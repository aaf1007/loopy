import { activeLaunchBot } from "@t3tools/client-runtime/state/home-launch-approval";
import type { BotSelection, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useEnvironment } from "../../state/environments";
import { useBots } from "../bots/useBots";

export function useLaunchAccess(
  environmentId: EnvironmentId,
  selection: BotSelection,
  threadId: ThreadId | null,
) {
  const host = useEnvironment(environmentId);
  const { data } = useBots(environmentId);
  const bot = activeLaunchBot(data, selection, threadId);
  const legacy =
    selection.home &&
    host?.entry.enabled === true &&
    host.connection.phase === "connected" &&
    host.serverConfig != null &&
    host.serverConfig.environment.capabilities.bots !== true;
  return {
    bot,
    directory: data,
    legacy,
    current: legacy || !!bot,
    scratchWorkspaceRoot: host?.serverConfig?.scratchWorkspaceRoot,
  };
}
