import { currentTeamItems, repairFeedLocation } from "@t3tools/client-runtime/bot-jobs";
import { useAtomValue } from "@effect/atom-react";
import {
  acceptsWorkRevision,
  fixLocationKey,
  isCodingAgent,
  type BotSelection,
  type EnvironmentId,
  type FixLocation,
  type FixOrigin,
  type ThreadId,
} from "@t3tools/contracts";
import { useState } from "react";
import { useAppActive } from "../../lib/appState";
import { useDeadlinePassed } from "../../lib/clock";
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
  activeLeadRevision,
  enabled,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  home: BotSelection | undefined;
  leadRevision: number | null;
  /** Null once the Lead completes, which ends its Morning plan. */
  activeLeadRevision: number | null;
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
  const canAsk = useAtomValue(serverEnvironment.botsTeamAction.permissionAtom(environmentId));
  const canPlan = useAtomValue(serverEnvironment.morningDecision.permissionAtom(environmentId));
  const canSchedule = useAtomValue(
    serverEnvironment.botsWeekdayChange.permissionAtom(environmentId),
  );
  const directory = useMobileBots(environmentId, !!(ready && home?.home));
  const owner =
    home?.home && !home.leadId && directory.isSuccess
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
    team: boolean;
    daily: boolean;
    morning: boolean;
    repair: boolean;
    checkout: boolean;
  }>({ key: null, team: false, daily: false, morning: false, repair: false, checkout: false });
  const hadTeam = previous.key === key && previous.team;
  const hadDaily = previous.key === key && previous.daily;
  const hadMorning = previous.key === key && previous.morning;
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
  const morningInput =
    visible &&
    canPlan &&
    capabilities?.privateFixes &&
    (owner?.enabled || activeLeadRevision !== null || hadMorning)
      ? location
      : null;
  const teamInput =
    visible &&
    canAsk &&
    capabilities?.botTeamRequests &&
    !directory.error &&
    owner &&
    !isCodingAgent(owner)
      ? {
          leadId: owner.id,
          threadId: null,
          ...(capabilities.botResearch && { includeResearch: true as const }),
        }
      : null;
  const requests = useEnvironmentQuery(
    teamInput ? serverEnvironment.botsTeamFeed({ environmentId, input: teamInput }) : null,
  );
  const teamReady = !!(teamInput && requests.isSuccess && !requests.error);
  const team =
    teamReady && teamInput && owner
      ? currentTeamItems(requests.data ?? [], teamInput, owner, directory.data?.teammates)
      : [];
  const weekdayInput =
    visible &&
    canSchedule &&
    capabilities?.botWeekdayBrief &&
    !directory.error &&
    owner?.enabled &&
    !isCodingAgent(owner)
      ? { id: owner.id }
      : null;
  const weekdays = useEnvironmentQuery(
    weekdayInput ? serverEnvironment.botsWeekday({ environmentId, input: weekdayInput }) : null,
  );
  const schedule = weekdayInput && weekdays.isSuccess && !weekdays.error ? weekdays.data : null;
  const weekday =
    schedule &&
    owner &&
    (!schedule.brief ||
      (schedule.brief.plan.id === owner.id &&
        (schedule.brief.plan.state !== "active" ||
          acceptsWorkRevision(owner, schedule.brief.plan.revision))))
      ? { bot: owner, ...schedule }
      : null;
  const watch = useEnvironmentQuery(
    dailyInput ? serverEnvironment.watchProject({ environmentId, input: dailyInput }) : null,
  );
  const mornings = useEnvironmentQuery(
    morningInput ? serverEnvironment.morningReview({ environmentId, input: morningInput }) : null,
  );
  const repairs = useEnvironmentQuery(
    repairInput
      ? serverEnvironment.repairFeed({ environmentId, input: repairFeedLocation(repairInput) })
      : null,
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
        acceptsWorkRevision(owner, job.origin.revision)
      );
    return (
      !!threadId &&
      (job.threadId === threadId ||
        (job.origin.kind === "thread" && job.origin.threadId === threadId))
    );
  }
  const owns = (plan: { owner: FixOrigin }, lead: number | null) =>
    matches({ origin: plan.owner, threadId: null }) &&
    (plan.owner.kind !== "thread" || (lead !== null && plan.owner.leadRevision === lead));
  const dailyReady = dailyInput && watch.isSuccess;
  const snapshot = dailyReady ? watch.data : null;
  const daily =
    snapshot?.kind === "ended" || (snapshot?.kind === "watch" && owns(snapshot.plan, leadRevision))
      ? snapshot
      : null;
  const hasTeam = teamReady ? team.length > 0 : hadTeam;
  const hasDaily = dailyReady ? !!daily : hadDaily;
  const morningReady = morningInput && mornings.isSuccess;
  const saved = morningReady ? mornings.data : null;
  const expired = useDeadlinePassed(saved?.plan ? Date.parse(saved.plan.expiresAt) : null);
  const visiblePlan = saved?.restricted ?? saved?.plan;
  const morning =
    visiblePlan &&
    !expired &&
    (visiblePlan.state === "active" || visiblePlan.state === "paused") &&
    owns(visiblePlan, activeLeadRevision)
      ? { plan: visiblePlan, report: saved?.restricted ? null : (saved?.report ?? null) }
      : null;
  const hasMorning = morningReady ? !!morning : hadMorning;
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
    hasTeam !== previous.team ||
    hasDaily !== previous.daily ||
    hasMorning !== previous.morning
  )
    setPrevious({ key, team: hasTeam, repair, checkout, daily: hasDaily, morning: hasMorning });
  const failed = !!(
    (teamInput && requests.error) ||
    (weekdayInput && weekdays.error) ||
    (dailyInput && watch.error) ||
    (hadMorning && morningInput && mornings.error) ||
    (repairInput && repairs.error) ||
    (checkoutInput && fixes.error)
  );
  const unavailable = !!(
    enabled &&
    active &&
    (failed ||
      (hadTeam && !teamReady) ||
      (hadDaily && !dailyReady) ||
      (hadMorning && !morningReady) ||
      (hadRepair && !repairReady) ||
      (hadCheckout && !checkoutReady))
  );
  return {
    team,
    refreshTeam: requests.refresh,
    weekday,
    refreshWeekday: weekdays.refresh,
    daily,
    refreshDaily: watch.refresh,
    morning,
    refreshMorning: mornings.refresh,
    items,
    results,
    unavailable,
    retry: failed
      ? () => {
          if (requests.error) requests.refresh();
          if (weekdays.error) weekdays.refresh();
          if (watch.error) watch.refresh();
          if (mornings.error) mornings.refresh();
          if (repairs.error) repairs.refresh();
          if (fixes.error) fixes.refresh();
        }
      : null,
    refreshRepairs: repairs.refresh,
    refreshCheckouts: fixes.refresh,
    label: host?.entry.target.label ?? "",
  };
}
