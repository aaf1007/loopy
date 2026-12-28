import { useGT } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, FixLocation, FixOrigin } from "@t3tools/contracts";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";

export function useDailyCheckLabels() {
  const gt = useGT();
  return {
    dailyActive: gt("Daily check active"),
    dailyReview: gt("Review daily check"),
    dailyPaused: gt("Daily check paused"),
    dailyReady: gt("Daily report ready"),
    dailyAttention: gt("Check daily report"),
  };
}

export function useCanWatch(environmentId: EnvironmentId) {
  const host = useEnvironment(environmentId);
  const allowed = useAtomValue(serverEnvironment.watchProjectAction.permissionAtom(environmentId));
  return !!(
    allowed &&
    host?.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.projectWatches
  );
}

export function useProjectWatch(environmentId: EnvironmentId, owner: FixOrigin | null) {
  const allowed = useCanWatch(environmentId);
  const input: FixLocation | null =
    owner?.kind === "home"
      ? { kind: "home", id: owner.id }
      : owner?.kind === "thread"
        ? { kind: "thread", threadId: owner.threadId }
        : null;
  const query = useEnvironmentQuery(
    allowed && input ? serverEnvironment.watchProject({ environmentId, input }) : null,
  );
  const failed = !allowed || !!query.error;
  const data = !failed && input && query.isSuccess ? query.data : null;
  return { data, failed, retry: query.refresh };
}
