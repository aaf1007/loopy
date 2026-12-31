import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";

export function useCanWeekday(environmentId: EnvironmentId) {
  const host = useEnvironment(environmentId);
  const permitted = useAtomValue(serverEnvironment.botsWeekdayChange.permissionAtom(environmentId));
  return !!(
    permitted &&
    host?.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.botWeekdayBrief
  );
}

export function useWeekday(environmentId: EnvironmentId, botId: string | undefined) {
  const enabled = useCanWeekday(environmentId) && !!botId;
  const feed = useEnvironmentQuery(
    enabled ? serverEnvironment.botsWeekday({ environmentId, input: { id: botId } }) : null,
  );
  const data = enabled && feed.isSuccess && !feed.error ? feed.data : null;
  return {
    enabled,
    error: feed.error,
    data: data && (!data.brief || data.brief.plan.id === botId) ? data : null,
  };
}
