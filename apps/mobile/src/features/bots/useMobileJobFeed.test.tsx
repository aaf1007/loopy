import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ThreadId, type BotSelection, type FixOrigin } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { useMobileJobFeed } from "./useMobileJobFeed";

const home = { id: "home", home: true };
const saved = ThreadId.make("saved");
const origin = { ...home, kind: "home", revision: 2 };
const job = { id: "project", jobId: "proof", origin, phase: "pending", threadId: null };
const live = Atom.make("live");
const active = Atom.make(true);
const allowed = Atom.make(true);
const supported = Atom.make(true);
const bot = Atom.make({
  id: "home",
  revision: 2,
  enabled: true,
  kind: "personal",
  homeThreadId: null as ThreadId | null,
});
const dailyResult = (owner: FixOrigin | null) =>
  AsyncResult.success(owner ? { kind: "watch", plan: { owner } } : { kind: "empty" }, {
    waiting: true,
  });
const daily = Atom.make(dailyResult(null));
const morningResult = (plan: object | null) =>
  AsyncResult.success(
    {
      plan: plan && { state: "active", expiresAt: "2099-01-01T00:00:00.000Z", ...plan },
      report: null,
    },
    { waiting: true },
  );
const weekdayResult = (id: string | null) =>
  AsyncResult.success(
    {
      timeZone: "Pacific/Honolulu",
      brief: id
        ? { plan: { id, revision: 2, state: "active" }, receipt: { state: "ready" } }
        : null,
    },
    { waiting: true },
  );
const team = Atom.make(AsyncResult.success<readonly object[]>([]));
const feedRequests = vi.fn((_params: unknown) => team);
const weekday = Atom.make(weekdayResult(null));
const schedule = vi.fn((_params: unknown) => weekday);
const morning = Atom.make<AsyncResult.AsyncResult<unknown, Error>>(morningResult(null));
const repairs = Atom.make(AsyncResult.success([{ job }], { waiting: true }));
const checkouts = Atom.make(
  AsyncResult.success({ results: [{ job: { ...job, phase: "proposed" } }] }, { waiting: true }),
);
const subscribe = vi.fn((_params: unknown) => repairs);
const preview = vi.fn((_params: unknown) => checkouts);
const review = vi.fn((_params: unknown) => morning);
vi.mock("../../lib/appState", () => ({ useAppActive: () => useAtomValue(active) }));
vi.mock("../../state/shell", () => ({ environmentShell: { statusAtom: () => live } }));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({
    presentation: {
      connection: { phase: "connected" },
      entry: { enabled: true, target: { label: "Host" } },
      serverConfig: {
        environment: {
          capabilities: {
            botTeamRequests: true,
            botResearch: useAtomValue(supported),
            projectWatches: true,
            botWeekdayBrief: useAtomValue(supported),
            projectRepairs: true,
            privateFixes: useAtomValue(supported),
          },
        },
      },
    },
  }),
}));
vi.mock("../threads/MobileBots", () => ({
  useMobileBots: () => ({ isSuccess: true, data: { bots: [useAtomValue(bot)] } }),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    botsTeamFeed: (params: unknown) => feedRequests(params),
    botsTeamAction: { permissionAtom: () => allowed },
    botsWeekday: (params: unknown) => schedule(params),
    botsWeekdayChange: { permissionAtom: () => allowed },
    watchProject: () => daily,
    morningReview: (params: unknown) => review(params),
    morningDecision: { permissionAtom: () => allowed },
    repairFeed: (params: unknown) => subscribe(params),
    privateFixFeed: (params: unknown) => preview(params),
    privateFixAction: { permissionAtom: () => allowed },
    watchProjectAction: { permissionAtom: () => allowed },
    repairAction: { permissionAtom: () => allowed },
  },
}));

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  feedRequests.mockClear();
  schedule.mockClear();
  subscribe.mockClear();
  preview.mockClear();
  review.mockClear();
  const registry = AtomRegistry.make();
  const node = document.createElement("div");
  const root = createRoot(node);
  function Feed(props: {
    threadId: ThreadId | null;
    home?: BotSelection | undefined;
    lead?: boolean | "completed" | undefined;
  }) {
    const feed = useMobileJobFeed({
      environmentId: EnvironmentId.make("mac"),
      threadId: props.threadId,
      home: props.home,
      leadRevision: props.lead ? 2 : null,
      activeLeadRevision: props.lead === true ? 2 : null,
      enabled: true,
    });
    return [
      feed.weekday?.brief?.receipt &&
        [feed.weekday.timeZone, feed.weekday.brief.receipt.state].join(" "),
      ...feed.team.map((job) =>
        job.phase === "restricted" ? (job.active ? "Stop" : "Hidden") : job.request.id,
      ),
      feed.daily?.kind,
      feed.morning?.plan.state,
      feed.items[0]?.job.phase,
      feed.results[0]?.job.phase,
      feed.unavailable && "hidden",
    ]
      .filter(Boolean)
      .join(" ");
  }
  return {
    registry,
    render: (
      threadId: ThreadId | null,
      selection?: BotSelection,
      isLead: boolean | "completed" = false,
    ) =>
      act(() =>
        root.render(
          <RegistryContext value={registry}>
            <Feed threadId={threadId} home={selection} lead={isLead} />
          </RegistryContext>,
        ),
      ),
    clearJobs() {
      registry.set(repairs, AsyncResult.success([]));
      registry.set(checkouts, AsyncResult.success({ results: [] }));
    },
    text: () => node.textContent,
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
      vi.unstubAllGlobals();
    },
  };
}

it.each([null, saved])("keeps scheduled results private to the live bot Home (%s)", (threadId) => {
  using view = mount();
  view.clearJobs();
  const { registry } = view;
  const owner = { ...registry.get(bot), homeThreadId: threadId };
  registry.set(bot, owner);
  registry.set(weekday, weekdayResult(home.id));
  view.render(threadId);
  expect(schedule).not.toHaveBeenCalled();
  view.render(threadId, home);
  expect(schedule).toHaveBeenCalledWith({ environmentId: "mac", input: { id: "home" } });
  const visible = "Pacific/Honolulu ready";
  expect(view.text()).toBe(visible);
  for (const gate of [allowed, active, supported]) {
    act(() => registry.set(gate, false));
    expect(view.text()).toBe("");
    act(() => registry.set(gate, true));
    expect(view.text()).toBe(visible);
  }
  act(() => registry.set(live, "connecting"));
  expect(view.text()).toBe("");
  act(() => registry.set(live, "live"));
  expect(view.text()).toBe(visible);
  for (const changes of [
    { enabled: false },
    { kind: "coding" },
    { revision: 3 },
    { homeThreadId: ThreadId.make("elsewhere") },
  ]) {
    act(() => registry.set(bot, { ...owner, ...changes }));
    expect(view.text()).toBe("");
  }
  act(() => registry.set(bot, owner));
  expect(view.text()).toBe(visible);
  act(() => registry.set(weekday, weekdayResult("other")));
  expect(view.text()).toBe("");
});

it.each([null, saved])(
  "uses the exact Home feed even before its first turn, then hides evidence when disconnected (%s)",
  (threadId) => {
    using view = mount();
    const { registry } = view;
    const owner = { ...registry.get(bot), homeThreadId: threadId };
    registry.set(bot, owner);
    view.render(threadId, home);
    expect(view.text()).toBe("pending proposed");
    const input = { kind: "home", id: home.id };
    expect(subscribe).toHaveBeenCalledWith({
      environmentId: "mac",
      input: { ...input, restrictedHistory: true },
    });
    expect(preview).toHaveBeenCalledWith({ environmentId: "mac", input });
    act(() => registry.set(live, "connecting"));
    expect(view.text()).toBe("hidden");
    act(() => registry.set(live, "live"));
    expect(view.text()).toBe("pending proposed");
    for (const gate of [allowed, active]) {
      act(() => registry.set(gate, false));
      expect(view.text()).not.toContain("pending");
      act(() => registry.set(gate, true));
      expect(view.text()).toBe("pending proposed");
    }
    act(() => registry.set(bot, { ...owner, homeThreadId: ThreadId.make("other") }));
    expect(view.text()).toBe("hidden");
    act(() => registry.set(bot, { ...owner, revision: 3 }));
    expect(view.text()).toBe("");
  },
);

it("does not start a project repair feed in an ordinary chat, but keeps redacted Stop after the Lead ends", () => {
  using view = mount();
  view.render(saved);
  expect(subscribe).not.toHaveBeenCalled();
  expect(view.text()).toBe("");
  const restricted = { ...job, phase: "restricted" };
  act(() => view.registry.set(repairs, AsyncResult.success([{ job: restricted }])));
  view.render(saved, undefined, true);
  expect(view.text()).toBe("restricted");
  view.render(saved);
  expect(view.text()).toBe("restricted");
  view.render(ThreadId.make("other"));
  expect(view.text()).toBe("");
});

it("hides a live Home daily check on access loss and rejects changes in the bot revision", () => {
  using view = mount();
  const { registry } = view;
  registry.set(daily, dailyResult({ ...origin, kind: "home" }));
  view.render(null, home);
  expect(view.text()).toContain("watch");
  for (const gate of [active, allowed]) {
    act(() => registry.set(gate, false));
    expect(view.text()).not.toContain("watch");
    act(() => registry.set(gate, true));
    expect(view.text()).toContain("watch");
  }
  act(() => registry.set(live, "connecting"));
  expect(view.text()).toBe("hidden");
  act(() => registry.set(live, "live"));
  expect(view.text()).toContain("watch");
  act(() => registry.set(bot, { ...registry.get(bot), revision: 3 }));
  expect(view.text()).not.toContain("watch");
});
it("shows the daily check only on the exact live Lead revision", () => {
  using view = mount();
  const setPlan = (threadId: ThreadId, leadRevision: number) =>
    act(() => view.registry.set(daily, dailyResult({ kind: "thread", threadId, leadRevision })));
  view.render(saved, undefined, true);
  setPlan(saved, 2);
  expect(view.text()).toBe("watch");
  setPlan(ThreadId.make("other"), 2);
  expect(view.text()).toBe("");
  setPlan(saved, 1);
  expect(view.text()).toBe("");
  setPlan(saved, 2);
  expect(view.text()).toBe("watch");
  view.render(saved);
  expect(view.text()).toBe("");
});

it("shows a saved Morning plan only to its exact owner and access, then restores it", () => {
  using view = mount();
  const { registry } = view;
  const save = (plan: object | null) => act(() => registry.set(morning, morningResult(plan)));
  const owner = { ...origin, kind: "home" };
  view.clearJobs();
  view.render(null, home);
  for (const hidden of [
    { owner, state: "review" },
    { owner, expiresAt: "2020-01-01T00:00:00.000Z" },
    { owner: { ...owner, id: "other" } },
    { owner: { ...owner, revision: 1 } },
    { owner: { kind: "thread", threadId: saved, leadRevision: 2 } },
  ]) {
    save(hidden);
    expect(view.text()).toBe("");
  }
  save({ owner, state: "paused" });
  expect(view.text()).toBe("paused");
  save({ owner });
  for (const [gate, off] of [
    [allowed, false],
    [supported, false],
    [active, false],
    [live, "connecting"],
  ] as const) {
    const before = registry.get<unknown>(gate);
    act(() => registry.set(gate as Atom.Writable<unknown>, off));
    expect(view.text()).not.toContain("active");
    act(() => registry.set(gate as Atom.Writable<unknown>, before));
    expect(view.text()).toBe("active");
  }
  const restricted = { owner, state: "paused", id: "saved", revision: 14 };
  act(() =>
    registry.set(
      morning,
      AsyncResult.success({ plan: null, report: null, restricted }, { waiting: true }),
    ),
  );
  expect(view.text()).toBe("paused");
  act(() => registry.set(bot, { ...registry.get(bot), revision: 3 }));
  expect(view.text()).toBe("");
  save({ owner });
  expect(view.text()).toBe("");
});
it("ends a Morning plan with its Lead and never reads one from an ordinary chat", () => {
  using view = mount();
  const { registry } = view;
  view.clearJobs();
  // A host that cannot serve plans must not add a notice to a chat that never had one.
  registry.set(morning, AsyncResult.fail(new Error("unsupported")));
  view.render(saved);
  expect(review).not.toHaveBeenCalled();
  view.render(saved, undefined, true);
  expect(review).toHaveBeenCalledWith({
    environmentId: "mac",
    input: { kind: "thread", threadId: saved },
  });
  expect(view.text()).toBe("");
  const plan = { owner: { kind: "thread", threadId: saved, leadRevision: 2 } };
  act(() => registry.set(morning, morningResult(plan)));
  expect(view.text()).toBe("active");
  act(() => registry.set(morning, AsyncResult.fail(new Error("offline"))));
  expect(view.text()).toBe("hidden");
  act(() => registry.set(morning, morningResult(plan)));
  view.render(saved, undefined, "completed");
  expect(view.text()).toBe("");
  view.render(saved, undefined, true);
  expect(view.text()).toBe("active");
  view.render(ThreadId.make("other"), undefined, true);
  expect(view.text()).toBe("");
});

it.each([null, saved])(
  "checks Home access again before showing research or a team reply (%s)",
  (threadId) => {
    using view = mount();
    view.clearJobs();
    const { registry } = view;
    const owner = { ...registry.get(bot), homeThreadId: threadId };
    registry.set(bot, owner);
    const lead = { id: owner.id, revision: 2 };
    const brief = { member: lead, text: "When?" };
    const request = {
      id: "research",
      lead,
      threadId: null,
      projectId: null,
      research: [{ title: "Update", text: "July 2" }],
      briefs: [brief],
    };
    const running = { phase: "running", request };
    const finished = { phase: "completed", request: { ...request, id: "answer" } };
    const teamReply = {
      phase: "completed",
      request: {
        ...request,
        research: undefined,
        briefs: [{ ...brief, member: { id: "former-member", revision: 1 } }],
      },
    };
    registry.set(
      team,
      AsyncResult.success([
        running,
        finished,
        teamReply,
        { ...running, request: { ...request, threadId: "other" } },
        { ...running, request: { ...request, lead: { ...lead, id: "other" } } },
      ]),
    );
    view.render(threadId);
    view.render(threadId, { ...home, leadId: "another-bot" });
    expect(feedRequests).not.toHaveBeenCalled();
    view.render(threadId, home);
    expect(feedRequests).toHaveBeenCalledWith({
      environmentId: "mac",
      input: { leadId: owner.id, threadId: null, includeResearch: true },
    });
    expect(view.text()).toBe("research answer Hidden");
    for (const change of [{ revision: 3 }, { enabled: false }]) {
      act(() => registry.set(bot, { ...owner, ...change }));
      expect(view.text()).toBe("Stop Hidden Hidden");
    }
    act(() => registry.set(bot, owner));
    act(() => registry.set(supported, false));
    expect(feedRequests).toHaveBeenLastCalledWith({
      environmentId: "mac",
      input: { leadId: owner.id, threadId: null },
    });
    expect(view.text()).toBe("Stop Hidden Hidden");
    act(() => registry.set(supported, true));
    for (const gate of [allowed, active]) {
      act(() => registry.set(gate, false));
      expect(view.text()).toBe(gate === active ? "" : "hidden");
      act(() => registry.set(gate, true));
      expect(view.text()).toBe("research answer Hidden");
    }
    act(() => registry.set(live, "connecting"));
    expect(view.text()).toBe("hidden");
    act(() => registry.set(live, "live"));
    expect(view.text()).toBe("research answer Hidden");
    act(() => registry.set(bot, { ...owner, homeThreadId: ThreadId.make("other") }));
    expect(view.text()).toBe("hidden");
  },
);

it.each(["feed", "directory"])("hides stale content when the %s changes first", (first) => {
  using view = mount();
  view.clearJobs();
  const { registry } = view;
  const publish = (revision: number) => {
    const lead = { id: home.id, revision };
    registry.set(
      team,
      AsyncResult.success([
        {
          phase: "completed",
          request: {
            id: "private-" + revision,
            lead,
            threadId: null,
            projectId: null,
            research: [{ title: "Source", text: "Note" }],
            briefs: [{ member: lead, text: "When?" }],
          },
        },
      ]),
    );
  };
  const update = () => registry.set(bot, { ...registry.get(bot), revision: 3 });
  publish(2);
  view.render(null, home);
  expect(view.text()).toBe("private-2");
  act(() => {
    if (first === "feed") publish(3);
    else update();
  });
  expect(view.text()).toBe("Hidden");
  act(() => {
    if (first === "feed") update();
    else publish(3);
  });
  expect(view.text()).toBe("private-3");
  act(() => publish(2));
  expect(view.text()).toBe("Hidden");
});
