import { useAtomValue } from "@effect/atom-react";
import {
  fixLocationKey,
  type BotSelection,
  type EnvironmentId,
  type FixLocation,
  type FixOrigin,
  type ThreadId,
} from "@t3tools/contracts";
import { useState } from "react";
import { useAppActive } from "../../lib/appState";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { useMobileBots } from "../threads/MobileBots";

export function useMobileJobFeed({
  environmentId,
  threadId,
  home,
  leadRevision,
  enabled,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  home: BotSelection | undefined;
  leadRevision: number | null;
  enabled: boolean;
}) {
  const { presentation: host } = useEnvironmentPresentation(environmentId);
  const capabilities = host?.serverConfig?.environment.capabilities;
  const live = useAtomValue(environmentShell.statusAtom(environmentId)) === "live";
  const active = useAppActive();
  const ready =
    enabled && active && live && host?.entry.enabled && host.connection.phase === "connected";
  const canRepair = useAtomValue(serverEnvironment.repairAction.permissionAtom(environmentId));
  const canWatch = useAtomValue(serverEnvironment.watchProjectAction.permissionAtom(environmentId));
  const canTry = useAtomValue(serverEnvironment.privateFixAction.permissionAtom(environmentId));
  const directory = useMobileBots(environmentId, !!(ready && home?.home));
  const owner =
    home?.home && directory.isSuccess
      ? directory.data?.bots.find((bot) => bot.id === home.id && bot.homeThreadId === threadId)
      : null;
  const location: FixLocation | null = home?.home
    ? { kind: "home", id: home.id }
    : threadId
      ? { kind: "thread", threadId }
      : null;
  const key = location ? JSON.stringify([environmentId, fixLocationKey(location), threadId]) : null;
  // An outgoing Lead can still own a running repair. Keep Stop reachable until the host settles it.
  const [previous, setPrevious] = useState<{
    key: string | null;
    daily: boolean;
    repair: boolean;
    checkout: boolean;
  }>({ key: null, daily: false, repair: false, checkout: false });
  const hadDaily = previous.key === key && previous.daily;
  const hadRepair = previous.key === key && previous.repair;
  const hadCheckout = previous.key === key && previous.checkout;
  const visible = ready && (!home?.home || owner);
  const repairInput =
    visible &&
    canRepair &&
    capabilities?.projectRepairs &&
    (owner || leadRevision !== null || threadId?.startsWith("repair-") || hadRepair)
      ? location
      : null;
  const checkoutInput =
    visible && canTry && capabilities?.privateFixes && (!home?.home || owner?.enabled)
      ? location
      : null;
  const dailyInput =
    visible &&
    canWatch &&
    capabilities?.projectWatches &&
    (owner?.enabled || leadRevision !== null || hadDaily)
      ? location
      : null;
  const watch = useEnvironmentQuery(
    dailyInput ? serverEnvironment.watchProject({ environmentId, input: dailyInput }) : null,
  );
  const repairs = useEnvironmentQuery(
    repairInput ? serverEnvironment.repairFeed({ environmentId, input: repairInput }) : null,
  );
  const fixes = useEnvironmentQuery(
    checkoutInput
      ? serverEnvironment.privateFixFeed({ environmentId, input: checkoutInput })
      : null,
  );
  function matches(job: { origin: FixOrigin; threadId: ThreadId | null }) {
    if (location?.kind === "home")
      return (
        owner?.enabled &&
        job.origin.kind === "home" &&
        job.origin.id === owner.id &&
        job.origin.revision === owner.revision
      );
    return (
      !!threadId &&
      (job.threadId === threadId ||
        (job.origin.kind === "thread" && job.origin.threadId === threadId))
    );
  }
  const dailyReady = dailyInput && watch.isSuccess;
  const snapshot = dailyReady ? watch.data : null;
  const daily =
    snapshot?.kind === "ended" ||
    (snapshot?.kind === "watch" &&
      matches({ origin: snapshot.plan.owner, threadId: null }) &&
      (snapshot.plan.owner.kind !== "thread" ||
        (leadRevision !== null && snapshot.plan.owner.leadRevision === leadRevision)))
      ? snapshot
      : null;
  const hasDaily = dailyReady ? !!daily : hadDaily;
  const repairReady = repairInput && repairs.isSuccess;
  const checkoutReady = checkoutInput && fixes.isSuccess;
  const items = repairReady
    ? (repairs.data?.filter(
        ({ job }) => job.phase === "restricted" || (job.phase !== "dismissed" && matches(job)),
      ) ?? [])
    : [];
  const results = checkoutReady
    ? (fixes.data?.results.filter(({ job }) => job.phase !== "dismissed" && matches(job)) ?? [])
    : [];
  const repair = repairReady ? items.length > 0 : hadRepair;
  const checkout = checkoutReady ? results.length > 0 : hadCheckout;
  if (
    previous.key !== key ||
    repair !== previous.repair ||
    checkout !== previous.checkout ||
    hasDaily !== previous.daily
  )
    setPrevious({ key, repair, checkout, daily: hasDaily });
  const failed = !!(
    (dailyInput && watch.error) ||
    (repairInput && repairs.error) ||
    (checkoutInput && fixes.error)
  );
  const unavailable = !!(
    enabled &&
    active &&
    (failed ||
      (hadDaily && !dailyReady) ||
      (hadRepair && !repairReady) ||
      (hadCheckout && !checkoutReady))
  );
  return {
    daily,
    refreshDaily: watch.refresh,
    items,
    results,
    unavailable,
    retry: failed
      ? () => {
          if (watch.error) watch.refresh();
          if (repairs.error) repairs.refresh();
          if (fixes.error) fixes.refresh();
        }
      : null,
    refreshRepairs: repairs.refresh,
    refreshCheckouts: fixes.refresh,
    label: host?.entry.target.label ?? "",
  };
}
