import {
  acceptsWorkRevision,
  teamJobActive,
  type TeamItem,
  type TeamLocation,
  type Teammate,
  fixRunning,
  isCodingAgent,
  isHomeResearch,
  numberedSources,
  type TeamJob,
  type ClientSettings,
  MAX_BOT_HANDOFF_LENGTH,
  type BotHandoff,
  type BotSummary,
  type BotDirectory,
  type BotMembership,
  type BriefSourceRef,
  type BriefAccess,
  type BriefAppsResult,
  type BriefDraft,
  type BriefDraftInput,
  type GmailReview,
  type GmailPermissions,
  type FixJob,
  type FixLocation,
  type FixOrigin,
  type RepairLocation,
  type MorningItem,
  type MorningReview,
  type ProjectWatch,
  type ProjectId,
  type WeekdayPlan,
  type RepairItem,
} from "@t3tools/contracts";

export function ownsHomeWork(
  home: Pick<BotSummary, "id" | "enabled" | "revision" | "workRevision">,
  origin: FixOrigin,
) {
  return (
    home.enabled &&
    origin.kind === "home" &&
    origin.id === home.id &&
    acceptsWorkRevision(home, origin.revision)
  );
}

export function repairFeedLocation(location: FixLocation): RepairLocation {
  return location.kind === "home" ? { ...location, restrictedHistory: true } : location;
}

export type BotIdentity = BotSummary & { membership?: BotMembership };

export function handoffDraft({ goal, request }: Pick<BotHandoff, "goal" | "request">) {
  return [goal, request].filter(Boolean).join("\n");
}

export function handoffEdit(value: string) {
  const text = value.trim();
  const tooLong = text.length > MAX_BOT_HANDOFF_LENGTH;
  return { text, tooLong, valid: text.length > 0 && !tooLong };
}

// The directory and work streams can arrive in either order. Hide stale replies immediately.
export function currentTeamItems(
  items: readonly TeamItem[],
  location: TeamLocation,
  lead: BotSummary,
  members: readonly Teammate[] | undefined,
) {
  const result: TeamItem[] = [];
  for (const item of items) {
    if (item.phase === "restricted") {
      result.push(item);
      continue;
    }
    const { request, createdAt } = item;
    if (request.threadId !== location.threadId || request.lead.id !== location.leadId) continue;
    const current =
      lead.enabled &&
      lead.id === location.leadId &&
      acceptsWorkRevision(lead, request.lead.revision) &&
      (request.research
        ? location.includeResearch && isHomeResearch(request)
        : request.briefs.every(({ member }) =>
            members?.some(
              (m) =>
                m.id === member.id &&
                m.enabled &&
                m.membership.leadId === lead.id &&
                acceptsWorkRevision(m, member.revision),
            ),
          ));
    result.push(
      current
        ? item
        : { phase: "restricted", id: request.id, createdAt, active: teamJobActive(item) },
    );
  }
  return result;
}

export function researchResult(job: TeamJob) {
  const { request, steps, phase } = job;
  if (!request.research || !isHomeResearch(request)) return null;
  const step = steps.find(({ memberId }) => memberId === request.lead.id);
  const answer =
    (phase === "completed" || phase === "partial") && step?.phase === "completed"
      ? step.result
      : null;
  const sources = numberedSources(request.research).map((source) => ({
    ...source,
    cited: answer?.includes(source.label) ?? false,
  }));
  return {
    question: request.briefs[0]!.text,
    answer,
    sources,
    cited: sources.filter((source) => source.cited).length,
    queued: phase === "running" && step?.phase === "queued",
  };
}

export function homeTeamProgress(bot: BotSummary) {
  return bot.enabled ? bot.teamProgress?.find((entry) => entry.threadId === null) : undefined;
}

export function chatIdentity(
  directory: BotDirectory | null | undefined,
  id: string | undefined,
): BotIdentity | undefined {
  if (!directory || !id) return;
  const member = directory.teammates?.find((item) => item.id === id);
  if (!member) return directory.bots.find((item) => item.id === id);
  const lead = directory.bots.find((item) => item.id === member.membership.leadId);
  return lead?.enabled ? member : { ...member, enabled: false };
}

export function projectBotChoices<T extends Pick<BotSummary, "enabled" | "kind">>(
  bots: readonly T[] | undefined,
  projectId: ProjectId | null,
) {
  return (
    bots?.filter(
      (bot) => bot.enabled && bot.kind !== "bot" && (bot.kind !== "coding" || projectId !== null),
    ) ?? []
  );
}

export function botGroups<T extends Pick<BotSummary, "kind" | "starter">>(
  bots: readonly T[],
  display: ClientSettings["botSidebar"],
) {
  if (display === "combined") return [{ kind: null, bots }];
  return [
    {
      kind: "bots" as const,
      bots: display === "agents" ? [] : bots.filter((bot) => !isCodingAgent(bot)),
    },
    { kind: "agents" as const, bots: display === "bots" ? [] : bots.filter(isCodingAgent) },
  ].filter((group) => group.bots.length);
}

export type HomeJob =
  | BotSummary["checkout"]
  | BotSummary["repair"]
  | BotSummary["dailyCheck"]
  | BotSummary["weekday"];
export type HomeJobStatus = NonNullable<HomeJob>["status"];
export type Visibility = { demo: boolean; repairs: boolean; daily: boolean; weekday: boolean };

export function homeJob(
  bot: Pick<BotSummary, "enabled" | "dailyCheck" | "repair" | "checkout" | "weekday">,
  show: Visibility,
): HomeJob {
  if (!bot.enabled) return;
  const checkout = show.demo ? bot.checkout : undefined;
  const repair = show.repairs ? bot.repair : undefined;
  const job = latestJob(repair, checkout);
  if (job && (attentionFor(job.status) || job.status === "working")) return job;
  const daily = show.daily ? bot.dailyCheck : undefined;
  const weekday = show.weekday ? bot.weekday : undefined;
  return latestJob(job, latestJob(daily, weekday));
}

function latestJob(a: HomeJob, b: HomeJob): HomeJob {
  if (!a || !b) return a ?? b;
  if (attentionFor(a.status) !== attentionFor(b.status)) return attentionFor(a.status) ? a : b;
  return a.updatedAt >= b.updatedAt ? a : b;
}

export function attentionFor(status: HomeJobStatus | undefined) {
  return (
    status === "approval" ||
    status === "waiting" ||
    status === "briefReview" ||
    status === "briefBlocked" ||
    status === "dailyReview" ||
    status === "dailyAttention" ||
    status === "repairFailed" ||
    status === "fileFailed" ||
    status === "failed" ||
    status === "stale" ||
    status === "unavailable"
  );
}

// The feed can confirm a running worker before its approval RPC returns. The next stage needs
// independent actions so a delayed response cannot disable Stop or overwrite its outcome.
export function jobActionKey(job: FixJob | RepairItem["job"]) {
  if (!("jobId" in job)) return job.id + (job.phase === "pending" ? "/consent" : "/worker");
  const stage = job.phase === "proposed" ? "consent" : fixRunning(job.phase) ? "working" : "result";
  return job.jobId + "/" + stage;
}

export function matchesMorningItem(plan: MorningReview, item: MorningItem, job: FixJob) {
  const { assignment, origin } = job;
  const { owner, source } = plan;
  if (
    !assignment ||
    job.source !== "support" ||
    job.projectId !== plan.projectId ||
    job.baseSha !== plan.baseSha
  )
    return false;
  if (owner.kind === "home") {
    if (origin.kind !== "home" || origin.id !== owner.id || origin.revision !== owner.revision)
      return false;
  } else if (
    owner.kind !== "thread" ||
    origin.kind !== "thread" ||
    origin.threadId !== owner.threadId ||
    !owner.leadRevision ||
    origin.leadRevision !== owner.leadRevision
  )
    return false;
  return (
    assignment.id === plan.id &&
    assignment.revision === plan.revision &&
    assignment.source.key === source.key &&
    assignment.source.revision === source.revision &&
    assignment.entry === item.entry &&
    assignment.entryRevision === item.entryRevision
  );
}

export type HostTimes = {
  timeZone: string | undefined;
  hostOffsetsMs?: ProjectWatch["hostOffsetsMs"] | undefined;
};

/** The device's own time-zone rules can be older, so they only apply when the host sent no offset. */
export function formatHostTime(
  { timeZone, hostOffsetsMs }: HostTimes,
  at: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  const offset = hostOffsetsMs?.[at];
  // @effect-diagnostics-next-line globalDate:off -- Intl throws on a malformed time instead of printing it.
  return new Date(Date.parse(at) + (offset ?? 0)).toLocaleString(undefined, {
    ...options,
    timeZone: offset === undefined ? timeZone : "UTC",
  });
}

export function formatBriefEnd(times: HostTimes, { start, end }: { start: string; end: string }) {
  const day = { dateStyle: "medium" } as const;
  const overnight = formatHostTime(times, start, day) !== formatHostTime(times, end, day);
  return formatHostTime(
    times,
    end,
    overnight ? { ...day, timeStyle: "short" } : { timeStyle: "short" },
  );
}

export function nextReportTime(plan: ProjectWatch | MorningReview | null | undefined) {
  if (plan?.state !== "active" || !plan.nextReportAt || ("source" in plan && !plan.checkoutSetup))
    return null;
  return formatHostTime(plan, plan.nextReportAt, { dateStyle: "medium", timeStyle: "short" });
}

export function formatWatchTime(
  plan: Pick<ProjectWatch, "timeZone" | "hostOffsetsMs">,
  at: string,
  format: "dateTime" | "time" = "dateTime",
): string {
  return formatHostTime(plan, at, {
    ...(format === "dateTime"
      ? ({ year: "numeric", month: "short", day: "numeric", second: "2-digit" } as const)
      : {}),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Saved with a private reply. Web and mobile must build the same value for the same suggestion. */
export function replyTimeContext(
  { timeZone, hostOffsetsMs }: HostTimes,
  calendar: BriefSourceRef | undefined,
  suggested: string | undefined,
  bookedUntil: string | undefined,
): string {
  const context = [calendar?.key, calendar?.revision, suggested, bookedUntil];
  if (!suggested || !bookedUntil || !hostOffsetsMs) return JSON.stringify([timeZone, ...context]);
  const offsets = [hostOffsetsMs[suggested], hostOffsetsMs[bookedUntil]];
  // The device zone affects the reply only if at least one time uses its clock rules.
  const fallback = offsets.some((offset) => offset === undefined) ? timeZone : null;
  return JSON.stringify([fallback, ...context, offsets]);
}

export function googleCheckFor(access: BriefAccess | null, key: string) {
  return access?.google?.checks?.find((check) => check.key === key);
}

export function hasInaccessibleBriefContent(access: BriefAccess | null, result: BriefAppsResult) {
  if (!result.googleVersion) return false;
  return (
    !!access?.google?.unavailable ||
    !!access?.google?.checks?.some(
      ({ key, denied }) =>
        denied &&
        (result.coverage.some(
          (record) =>
            record.key === key && (record.state === "checked" || record.state === "truncated"),
        ) ||
          result.entries.some((entry) => entry.source === key) ||
          result.drafts.some((draft) => draft.source.key === key)),
    )
  );
}

export function briefSourcesFor(
  access: BriefAccess | null,
  { botId, scoped }: { botId: string; scoped: boolean },
) {
  return (
    access?.sources.filter(
      (source) =>
        source.sample ||
        (!access.google?.unavailable && (source.botIds ? source.botIds.includes(botId) : !scoped)),
    ) ?? []
  );
}

type WeekdaySource = WeekdayPlan["sources"][number];

export function briefGrants(access: BriefAccess | null, botId: string) {
  if (!access?.google || access.google.unavailable) return [];
  return briefSourcesFor(access, { botId, scoped: true })
    .filter((item) => !item.sample)
    .map(({ key, kind, account, revision, readGrants }) => {
      const grant = readGrants?.find((g) => g.id === botId)?.version;
      const ref: WeekdaySource = { key, kind, revision, ...(grant && { grant }) };
      return { account, ref };
    })
    .sort((a, b) => Number(a.ref.kind === "calendar") - Number(b.ref.kind === "calendar"));
}

export function weekdayChoices(access: BriefAccess | null, botId: string) {
  return briefGrants(access, botId).filter(({ ref }) => !googleCheckFor(access, ref.key)?.denied);
}

export function sameWeekdaySource(a: WeekdaySource, b: WeekdaySource) {
  return a.key === b.key && a.kind === b.kind && a.revision === b.revision && a.grant === b.grant;
}

type WeekdayOptions = ReturnType<typeof weekdayChoices>;

export function defaultWeekdaySources(options: WeekdayOptions) {
  return options
    .map((o) => o.ref)
    .filter((s) => options.filter((o) => o.ref.kind === s.kind).length === 1);
}

export function weekdaySelection({
  plan,
  hour,
  projectIds,
  sources,
  projects,
  options,
}: Pick<WeekdayPlan, "projectIds" | "sources" | "hour"> & {
  plan: WeekdayPlan | undefined;
  projects: readonly { id: string }[];
  options: WeekdayOptions;
}) {
  const missing =
    sources.some((s) => !options.some((o) => sameWeekdaySource(o.ref, s))) ||
    projectIds.some((id) => !projects.some((p) => p.id === id));
  const unchanged =
    plan?.state === "active" &&
    hour === plan.hour &&
    projectIds.length === plan.projectIds.length &&
    projectIds.every((id) => plan.projectIds.includes(id)) &&
    sources.length === plan.sources.length &&
    sources.every((s) => plan.sources.some((ref) => sameWeekdaySource(ref, s)));
  return { missing, unchanged, canSave: !missing && projectIds.length + sources.length > 0 };
}

export function weekdayTime(hour: WeekdayPlan["hour"]) {
  // A chosen wall-clock hour is independent of the viewing device's time zone.
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(hour * 3_600_000);
}

export type GmailAccount = Pick<GmailReview, "from" | "key" | "version"> & GmailPermissions;

export function gmailFor(access: BriefAccess | null, botId: string): GmailAccount | null {
  if (!access?.google || access.google.unavailable) return null;
  const source = access.sources.find(
    (item) => item.kind === "mail" && !item.sample && item.botIds?.includes(botId),
  );
  const grant = source?.mail?.find((item) => item.id === botId);
  if (!source || !grant) return null;
  const check = googleCheckFor(access, source.key);
  if (check?.denied) return null;
  const send = grant.send && check?.mail?.send !== false;
  const saveDraft = grant.saveDraft && check?.mail?.saveDraft !== false;
  if (!send && !saveDraft) return null;
  return {
    key: source.key,
    from: source.account,
    version: access.google.version,
    send,
    saveDraft,
  };
}

export function canDeliver(account: GmailAccount | null, review: GmailReview) {
  return (
    !!account &&
    account.key === review.key &&
    account.from === review.from &&
    account.version === review.version &&
    account[review.operation]
  );
}

export function dismissMailReceipt(
  bot: Pick<BotSummary, "id" | "revision">,
  saved: BriefDraft,
): BriefDraftInput | null {
  const { mail, source, entry, entryRevision, version } = saved;
  if (!mail || mail.state === "review") return null;
  return {
    id: bot.id,
    revision: bot.revision,
    source,
    entry,
    entryRevision,
    version,
    change: { type: "dismissMail", state: mail.state },
  };
}
