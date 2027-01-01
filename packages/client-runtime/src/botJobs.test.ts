import { ProjectId, ThreadId, type WeekdayPlan } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { activeLaunchBot } from "./state/homeLaunchApproval.ts";
import {
  attentionFor,
  botGroups,
  projectBotChoices,
  briefSourcesFor,
  briefGrants,
  defaultWeekdaySources,
  weekdaySelection,
  weekdayChoices,
  sameWeekdaySource,
  weekdayTime,
  gmailFor,
  canDeliver,
  chatIdentity,
  formatBriefEnd,
  formatHostTime,
  formatWatchTime,
  homeJob,
  ownsHomeWork,
  replyTimeContext,
} from "./botJobs.ts";

it("keeps Home work through memory edits and rejects stale, unrelated and future grants", () => {
  const home = { id: "dawn", revision: 4, workRevision: 2, enabled: true };
  const origin = { kind: "home", id: home.id, revision: 2 } as const;
  expect(ownsHomeWork(home, origin)).toBe(true);
  expect(ownsHomeWork({ ...home, enabled: false }, origin)).toBe(false);
  expect(ownsHomeWork({ ...home, workRevision: 3 }, origin)).toBe(false);
  expect(ownsHomeWork(home, { ...origin, revision: 5 })).toBe(false);
  expect(ownsHomeWork(home, { ...origin, id: "scout" })).toBe(false);
  expect(
    ownsHomeWork(home, { kind: "thread", threadId: ThreadId.make("dawn"), leadRevision: 2 }),
  ).toBe(false);
  expect(ownsHomeWork({ id: home.id, enabled: true, revision: 4 }, origin)).toBe(false);
});

it("keeps role-free profiles compatible and requires a real project for coding agents", () => {
  const legacy = { enabled: true };
  const coding = { ...legacy, kind: "coding" } as const;
  const bots = [legacy, coding, { ...legacy, kind: "bot" } as const, { ...coding, enabled: false }];
  expect(projectBotChoices(bots, null)).toEqual([legacy]);
  expect(projectBotChoices(bots, ProjectId.make("cue"))).toEqual([legacy, coding]);
});

it.each([
  ["combined", [["a", "b", "c"]]],
  ["grouped", [["b"], ["a", "c"]]],
  ["bots", [["b"]]],
  ["agents", [["a", "c"]]],
] as const)("shows %s without matching by name or avatar", (mode, expected) => {
  const profiles = [
    { id: "a", kind: "coding", name: "Scout" },
    { id: "b", kind: "bot", name: "Scout" },
    { id: "c", starter: "bolt", name: "Renamed" },
  ] as const;
  expect(botGroups(profiles, mode).map(({ bots }) => bots.map((bot) => bot.id))).toEqual(expected);
});

it("looks up a teammate by identity and disables it until its own lead is available", () => {
  const lead = {
    id: "bolt",
    name: "Scout",
    avatar: "Scout",
    revision: 2,
    modelSelection: null,
    enabled: true,
    pending: 0,
    toolCount: 0,
    needsReview: false,
    homeThreadId: null,
  } as const;
  const member = { ...lead, id: "reviewer", membership: { leadId: lead.id, role: "Test" } };
  const directory = { bots: [lead], teammates: [member], connectors: [] };
  const chat = ThreadId.make("export");
  const assignment = { id: member.id, home: false, leadId: lead.id };
  expect(activeLaunchBot(directory, assignment, chat)).toBe(member);
  expect(activeLaunchBot(directory, { ...assignment, leadId: "different" }, chat)).toBeNull();
  expect(activeLaunchBot(directory, { id: member.id, home: false }, chat)).toBeNull();
  expect(chatIdentity(directory, lead.id)).toBe(lead);
  expect(chatIdentity(directory, member.id)).toBe(member);
  expect(chatIdentity(directory, "Scout")).toBeUndefined();
  for (const bots of [[], [{ ...lead, id: "other" }], [{ ...lead, enabled: false }]]) {
    expect(chatIdentity({ ...directory, bots }, member.id)?.enabled).toBe(false);
    expect(activeLaunchBot({ ...directory, bots }, assignment, chat)).toBeNull();
  }
});

const visibility = { repairs: true, daily: true, demo: true, weekday: true };
const bot = {
  enabled: true,
  repair: { status: "waiting", updatedAt: "2026-12-28T08:00:00Z" },
  checkout: { status: { passed: 3 }, updatedAt: "2026-12-28T08:20:00Z" },
  dailyCheck: { status: "dailyReady", updatedAt: "2026-12-28T08:30:00Z" },
} as const;
it("does not bury a worker question under a later success or expose disabled jobs", () => {
  expect(homeJob(bot, visibility)).toEqual(bot.repair);
  expect(homeJob({ ...bot, enabled: false }, visibility)).toBeUndefined();
  expect(homeJob(bot, { ...visibility, repairs: false })).toEqual(bot.dailyCheck);
  expect(homeJob(bot, { ...visibility, repairs: false, daily: false })).toEqual(bot.checkout);
});
it("shows a private brief only with its capability and keeps pending approvals ahead of it", () => {
  const weekday = { status: "briefReady", updatedAt: "2026-12-28T09:30:00Z" } as const;
  const current = { ...bot, weekday };
  expect(homeJob(current, visibility)).toBe(bot.repair);
  expect(homeJob(current, { ...visibility, repairs: false })).toBe(weekday);
  expect(homeJob(current, { ...visibility, repairs: false, weekday: false })).toBe(bot.dailyCheck);
  const warning = { ...bot.dailyCheck, status: "dailyAttention" } as const;
  expect(homeJob({ ...current, dailyCheck: warning }, { ...visibility, repairs: false })).toBe(
    warning,
  );
});
it.each([
  "briefBlocked",
  "briefReview",
  "dailyReview",
  "dailyAttention",
  "fileFailed",
  "approval",
  "waiting",
  "stale",
] as const)("marks %s as needing the owner", (status) => {
  expect(attentionFor(status)).toBe(true);
});
it.each([
  "briefReading",
  "briefReady",
  "repairDone",
  "filePassed",
  "dailyReady",
  "working",
  "expired",
] as const)("does not interrupt for %s", (status) => {
  expect(attentionFor(status)).toBe(false);
});

it("displays the host's wall time even when the phone has different time-zone rules", () => {
  const at = "2026-12-29T02:09:49.000Z";
  const utc = (iso: string) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: "UTC",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
    }).format(Date.parse(iso));
  expect(formatWatchTime({ timeZone: "UTC", hostOffsetsMs: { [at]: -7 * 3_600_000 } }, at)).toBe(
    utc("2026-12-28T19:09:49.000Z"),
  );
  expect(formatWatchTime({ timeZone: "Asia/Tokyo", hostOffsetsMs: { [at]: 0 } }, at)).toBe(utc(at));
  expect(formatWatchTime({ timeZone: "UTC" }, at)).toBe(utc(at));
  const clock = new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
  });
  expect(
    formatWatchTime({ timeZone: "UTC", hostOffsetsMs: { [at]: -7 * 3_600_000 } }, at, "time"),
  ).toBe(clock.format(Date.parse("2026-12-28T19:09:49.000Z")));
});

it("includes the end date only when a calendar event crosses midnight on the host", () => {
  const start = "2026-12-30T23:30:00Z";
  const end = "2026-12-31T00:30:00Z";
  const utc = { timeZone: "UTC" };
  const local = { ...utc, hostOffsetsMs: { [start]: -8 * 3600000, [end]: -8 * 3600000 } };
  expect(formatBriefEnd(local, { start, end })).toBe(
    formatHostTime(local, end, { timeStyle: "short" }),
  );
  expect(formatBriefEnd(utc, { start, end })).toBe(
    formatHostTime(utc, end, { dateStyle: "medium", timeStyle: "short" }),
  );
});

it("keeps an all-day date on the host's day and falls back for a host without offsets", () => {
  const midnight = "2026-12-29T07:00:00.000Z";
  const day = { dateStyle: "medium" } as const;
  const utc = (iso: string) =>
    new Intl.DateTimeFormat(undefined, { ...day, timeZone: "UTC" }).format(Date.parse(iso));
  // Older rules put this instant at 11 PM on the previous day.
  const phone = { timeZone: "America/Los_Angeles" };
  expect(formatHostTime(phone, midnight, day)).toBe(utc("2026-12-28"));
  const host = { ...phone, hostOffsetsMs: { [midnight]: -7 * 3_600_000 } };
  expect(formatHostTime(host, midnight, day)).toBe(utc("2026-12-29"));
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  expect(formatHostTime({ timeZone: undefined }, midnight)).toBe(
    formatHostTime({ timeZone }, midnight),
  );
});

it("changes a reply's saved context only when its suggested time reads differently", () => {
  const [suggested, booked] = ["2026-12-29T04:58:00.000Z", "2026-12-29T04:30:00.000Z"];
  const calendar = { key: "events", revision: 1 };
  const zone = "America/Vancouver";
  const context = (hour: number | null, at: string | undefined = suggested) =>
    replyTimeContext(
      {
        timeZone: zone,
        hostOffsetsMs:
          hour === null ? undefined : { [suggested]: hour * 3_600_000, [booked]: hour * 3_600_000 },
      },
      calendar,
      at,
      booked,
    );
  const original = JSON.stringify([zone, "events", 1, suggested, booked]);
  expect(context(null)).toBe(original);
  expect(context(-7)).not.toBe(original);
  expect(context(-7)).not.toBe(context(-8));
  const fromAnotherZone = (offsets?: Record<string, number>) =>
    replyTimeContext(
      { timeZone: "America/Los_Angeles", hostOffsetsMs: offsets },
      calendar,
      suggested,
      booked,
    );
  const same = { [suggested]: -7 * 3_600_000, [booked]: -7 * 3_600_000 };
  expect(fromAnotherZone(same)).toBe(context(-7));
  expect(fromAnotherZone({ ...same, [booked]: -8 * 3_600_000 })).not.toBe(context(-7));
  expect(fromAnotherZone()).not.toBe(context(null));
  const partial = { [suggested]: same[suggested]! };
  expect(fromAnotherZone(partial)).not.toBe(
    replyTimeContext({ timeZone: zone, hostOffsetsMs: partial }, calendar, suggested, booked),
  );
  const busy = (hour: number) =>
    replyTimeContext(
      { timeZone: zone, hostOffsetsMs: { [booked]: hour * 3_600_000 } },
      calendar,
      undefined,
      booked,
    );
  expect(busy(-7)).toBe(JSON.stringify([zone, "events", 1, null, booked]));
});

it("never rebinds a Gmail review to another account, grant or bot", () => {
  const source = {
    kind: "mail" as const,
    key: "one",
    account: "maya@example.invalid",
    revision: 1,
    label: "Gmail",
    sample: false,
    botIds: ["loopy", "bolt"],
    mail: [
      { id: "loopy", send: true, saveDraft: false },
      { id: "bolt", send: false, saveDraft: true },
    ],
  };
  const access = {
    sources: [source],
    version: "demo",
    unavailable: false,
    google: { version: "one", unavailable: false },
  };
  const review = {
    operation: "send" as const,
    key: "one",
    version: "one",
    from: source.account,
    to: "sam@example.invalid",
    subject: "Invite",
  };
  const sender = gmailFor(access, "loopy");
  expect(canDeliver(sender, review)).toBe(true);
  expect(canDeliver(gmailFor(access, "bolt"), review)).toBe(false);
  expect(canDeliver(gmailFor(access, "bolt"), { ...review, operation: "saveDraft" })).toBe(true);
  expect(canDeliver(sender, { ...review, operation: "saveDraft" })).toBe(false);
  for (const change of [
    { version: "two" },
    { key: "replacement" },
    { from: "ant@example.invalid" },
  ]) {
    expect(canDeliver(sender, { ...review, ...change })).toBe(false);
  }
  expect(
    gmailFor({ ...access, google: { version: "one", unavailable: true } }, "loopy"),
  ).toBeNull();
  expect(gmailFor(access, "scout")).toBeNull();
  const checks = [{ key: "one", denied: false, mail: { saveDraft: true, send: false } }];
  const limited = { ...access, google: { ...access.google, checks } };
  expect(gmailFor(limited, "loopy")).toBeNull();
  expect(gmailFor(limited, "bolt")).toMatchObject({ send: false, saveDraft: true });
  const denied = {
    ...access,
    google: { ...access.google, checks: [{ key: "one", denied: true }] },
  };
  expect(gmailFor(denied, "loopy")).toBeNull();
  expect(gmailFor(denied, "bolt")).toBeNull();
  expect(briefSourcesFor(denied, { botId: "loopy", scoped: true })).toEqual([source]);
  for (const change of [
    { sample: true },
    { botIds: [] },
    { mail: [] },
    { kind: "calendar" as const },
  ]) {
    expect(gmailFor({ ...access, sources: [{ ...source, ...change }] }, "loopy")).toBeNull();
  }
});

it.each([
  ["loopy", true, ["mine", "sample"]],
  ["scout", true, ["sample"]],
  ["scout", false, ["legacy", "sample"]],
] as const)(
  "shows only %s's authorized brief sources with per-bot access %s",
  (botId, scoped, expected) => {
    const source = {
      kind: "mail" as const,
      key: "legacy",
      account: "example@example.invalid",
      sample: false,
      revision: 1,
      label: "Mail",
    };
    const access = {
      sources: [
        source,
        { ...source, key: "mine", botIds: ["loopy"] },
        { ...source, key: "unclaimed", botIds: [] },
        { ...source, key: "sample", sample: true },
      ],
      unavailable: false,
      version: "one",
    };
    expect(briefSourcesFor(access, { botId, scoped }).map((item) => item.key)).toEqual(expected);
    const offline = { ...access, google: { version: "none", unavailable: true } };
    expect(briefSourcesFor(offline, { botId, scoped }).map((item) => item.key)).toEqual(["sample"]);
  },
);

it("binds a weekday selection to a single continuous bot grant without copying send access", () => {
  const source = {
    key: "mail",
    account: "sam@example.test",
    label: "Gmail",
    sample: false,
    kind: "mail",
    revision: 1,
    botIds: ["loopy"],
    mail: [{ id: "loopy", send: true, saveDraft: true }],
    readGrants: [{ id: "loopy", version: "one" }],
  } as const;
  const access = {
    version: "one",
    unavailable: false,
    google: { version: "one", unavailable: false },
    sources: [
      { ...source, key: "calendar", kind: "calendar" as const, readGrants: [] },
      source,
      { ...source, sample: true, key: "test" },
    ],
  };
  const choices = weekdayChoices(access, "loopy");
  expect(choices).toEqual([
    { account: source.account, ref: { key: "mail", kind: "mail", revision: 1, grant: "one" } },
    { account: source.account, ref: { key: "calendar", kind: "calendar", revision: 1 } },
  ]);
  expect(weekdayChoices(access, "bolt")).toEqual([]);
  expect(
    weekdayChoices({ ...access, google: { ...access.google, unavailable: true } }, "loopy"),
  ).toEqual([]);
  const denied = {
    ...access,
    google: { ...access.google, checks: [{ key: "mail", denied: true }] },
  };
  expect(briefGrants(denied, "loopy")).toEqual(choices);
  expect(weekdayChoices(denied, "loopy")).toEqual([choices[1]]);
  const mail = choices[0]!.ref;
  expect(defaultWeekdaySources(choices)).toEqual(choices.map((o) => o.ref));
  const other = { account: "other@example.test", ref: { ...mail, key: "mail-2" } };
  expect(defaultWeekdaySources([...choices, other])).toEqual([choices[1]!.ref]);
  expect(sameWeekdaySource(mail, { ...mail, grant: "new" })).toBe(false);
  expect(sameWeekdaySource(mail, { ...mail })).toBe(true);
  expect(weekdayTime(8)).toBe(
    new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(Date.parse("2026-12-31T08:00:00Z")),
  );
});

it("keeps a saved routine distinct from an empty, stale or changed selection", () => {
  const id = ProjectId.make("p");
  const plan: WeekdayPlan = {
    id: "loopy",
    revision: 1,
    version: "one",
    hour: 8,
    timeZone: "UTC",
    nextAt: "2027-01-04T08:00:00Z",
    state: "active",
    projectIds: [id],
    sources: [{ key: "mail", kind: "mail", grant: "read", revision: 1 }],
  };
  const options = [{ account: "test@example.test", ref: plan.sources[0]! }];
  const draft = {
    plan,
    hour: plan.hour,
    projectIds: plan.projectIds,
    sources: plan.sources,
    options,
    projects: [{ id }],
  };
  expect(weekdaySelection(draft)).toEqual({ canSave: true, missing: false, unchanged: true });
  for (const change of [
    { projects: [] },
    { options: [{ account: "test@example.test", ref: { ...plan.sources[0]!, grant: "new" } }] },
  ]) {
    expect(weekdaySelection({ ...draft, ...change })).toMatchObject({
      canSave: false,
      missing: true,
    });
  }
  expect(weekdaySelection({ ...draft, projectIds: [], sources: [] })).toMatchObject({
    canSave: false,
    missing: false,
  });
  expect(weekdaySelection({ ...draft, hour: 9 }).unchanged).toBe(false);
  for (const state of ["blocked", "paused"] as const) {
    expect(weekdaySelection({ ...draft, plan: { ...plan, state } }).unchanged).toBe(false);
  }
});
