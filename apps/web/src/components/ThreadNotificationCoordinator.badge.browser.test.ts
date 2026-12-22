import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { AnyRouter } from "@tanstack/react-router";
import { EnvironmentId } from "@t3tools/contracts";
import {
  DEFAULT_CLIENT_SETTINGS,
  type NotificationState,
  type NotificationStates,
} from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { fakeTimers, stubGlobal } from "../../test/render";
import { readNotificationFocusId, setNotificationFocus } from "../notificationFocus";
import { NOTIFICATION_RECEIPTS_KEY } from "../threadNotifications";
import { useUiStateStore } from "../uiStateStore";
import { RELEASED_COMPLETION_GRACE_MS } from "./ThreadNotificationCoordinator.logic";

const state = vi.hoisted(() => ({
  mode: "notifications",
  inApp: false,
  states: {} as unknown as NotificationStates,
  toast: vi.fn(),
  closeToast: vi.fn(),
  shells: null as unknown as { set: (id: string, value: unknown) => void },
  navigate: vi.fn(),
  sound: vi.fn(),
  unlock: vi.fn(),
  badge: vi.fn(),
  settingsListeners: new Set<() => void>(),
}));
vi.mock(import("./ui/toast"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    toastManager: {
      ...actual.toastManager,
      add: state.toast as never,
      close: state.closeToast as never,
    },
  };
});
vi.mock(import("../state/shell"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentShell: {
      ...actual.environmentShell,
      stateValueAtom: ((id: string) => shellAtom(id)) as never,
    },
  };
});
vi.mock(import("../state/projects"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentProjects: {
      ...actual.environmentProjects,
      get projectsAtom() {
        return projectsAtom as never;
      },
    },
  };
});
vi.mock(import("../state/presentation"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentSummaries: {
      ...actual.environmentSummaries,
      // Read lazily: the factory runs before this module's own bindings exist.
      get connectedEnvironmentIdsAtom() {
        return environmentIdsAtom as never;
      },
      get environmentIdsAtom() {
        return environmentIdsAtom as never;
      },
    },
  };
});
vi.mock(import("../state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentThreadShells: {
      ...actual.environmentThreadShells,
      pendingSubagentRequestsAtom: (() => subagentRequestsAtom) as never,
      get delegatedUnderParentAtom() {
        return noDelegatedAtom as never;
      },
    },
  };
});
vi.mock(import("../hooks/useSettings"), async (original) => ({
  ...(await original()),
  subscribeClientSettings: ((listener: () => void) => {
    state.settingsListeners.add(listener);
    return () => state.settingsListeners.delete(listener);
  }) as never,
  getClientSettings: (() => ({
    ...fixtures.settings,
    notificationMode: state.mode,
    notificationStates: state.states,
    inAppNotificationsEnabled: state.inApp,
  })) as never,
}));
vi.mock(import("../threadNotifications"), async (original) => ({
  ...(await original()),
  playNotificationSound: state.sound,
  unlockNotificationAudio: state.unlock,
  setNotificationBadge: state.badge,
}));

import { startThreadNotifications } from "./ThreadNotificationCoordinator";

const fixtures = projectProfileFixtures();
const projectsAtom = Atom.make<readonly EnvironmentProject[]>(fixtures.projects).pipe(
  Atom.keepAlive,
);
const drainNotifications = () => navigator.locks.request(NOTIFICATION_RECEIPTS_KEY, () => {});

let registry: AtomRegistry.AtomRegistry;
const shellAtom = Atom.family((_id: string) => Atom.make<unknown>(null));
const environmentIdsAtom = Atom.make<ReadonlyArray<string>>([]);
const subagentRequestsAtom = Atom.make<ReadonlyMap<string, string>>(new Map()).pipe(Atom.keepAlive);
const noDelegatedAtom = Atom.make<ReadonlySet<string>>(new Set<string>());
state.shells = { set: (id, value) => registry.set(shellAtom(id), value) };

class TestNotification extends EventTarget {
  static permission = "granted";
  static sent: TestNotification[] = [];
  close = vi.fn();
  get tag() {
    return this.options.tag ?? "";
  }
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    super();
    TestNotification.sent.push(this);
  }
}

const thread = {
  id: "thread",
  projectId: "project",
  snoozed: false,
  title: "Test thread",
  archivedAt: null as string | null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  pendingRequestId: "request-1",
  pendingGuestMessageCount: 0,
  lastErrorClass: null as string | null,
  session: null as { status: string } | null,
  latestTurn: { turnId: "turn", state: "running", completedAt: null as string | null },
};
let focused = false;
let visibility = "visible";

const SHELL_NOW = DateTime.makeUnsafe("2026-09-13T07:00:00.000Z");

function toV2ThreadShell(input: typeof thread) {
  const latestTurn = input.latestTurn;
  return {
    id: input.id,
    projectId: input.projectId,
    snoozedUntil: input.snoozed ? DateTime.makeUnsafe("2099-01-01T00:00:00Z") : null,
    snoozedAt: input.snoozed ? SHELL_NOW : null,
    title: input.title,
    providerInstanceId: "codex",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: input.id,
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: latestTurn.turnId,
    activeRunId: null,
    status:
      latestTurn.state === "completed"
        ? "completed"
        : latestTurn.state === "error" || input.session?.status === "error"
          ? "failed"
          : "running",
    pendingRuntimeRequest: input.hasPendingUserInput
      ? { id: input.pendingRequestId, kind: "user_input", createdAt: SHELL_NOW }
      : input.hasPendingApprovals
        ? { id: input.pendingRequestId, kind: "command", createdAt: SHELL_NOW }
        : null,
    pendingGuestMessageCount: input.pendingGuestMessageCount,
    lastErrorClass: input.lastErrorClass,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: SHELL_NOW,
    updatedAt: SHELL_NOW,
    latestRunRequestedAt: SHELL_NOW,
    latestRunStartedAt: SHELL_NOW,
    latestRunCompletedAt: latestTurn.completedAt
      ? DateTime.makeUnsafe(latestTurn.completedAt)
      : undefined,
    archivedAt: input.archivedAt ? DateTime.makeUnsafe(input.archivedAt) : null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

function shell(overrides: Partial<typeof thread> = {}, ...others: Partial<typeof thread>[]) {
  return {
    status: "live",
    snapshot: Option.some({
      threads: [overrides, ...others].map((override) =>
        toV2ThreadShell({ ...thread, ...override }),
      ),
    }),
  };
}
// The mocked modules read `state` and the focus flags, so every test resets them before
// starting the service.
function setup() {
  vi.clearAllMocks();
  const stack = new AsyncDisposableStack();
  registry = AtomRegistry.make();
  const testRegistry = registry;
  localStorage.removeItem(NOTIFICATION_RECEIPTS_KEY);
  stack.defer(() => localStorage.removeItem(NOTIFICATION_RECEIPTS_KEY));
  stack.defer(() => testRegistry.dispose());
  state.mode = "notifications";
  state.inApp = false;
  state.states = DEFAULT_CLIENT_SETTINGS.notificationStates;
  state.settingsListeners.clear();
  registry.set(environmentIdsAtom, ["one", "two"]);
  state.shells.set("one", shell());
  state.shells.set("two", shell());
  focused = false;
  visibility = "visible";
  TestNotification.permission = "granted";
  TestNotification.sent = [];
  stack.use(stubGlobal("Notification", TestNotification));
  stack.use(vi.spyOn(window, "focus").mockImplementation(() => undefined));
  stack.use(vi.spyOn(document, "hasFocus").mockImplementation(() => focused));
  stack.use(
    vi
      .spyOn(document, "visibilityState", "get")
      .mockImplementation(() => visibility as DocumentVisibilityState),
  );
  const routeListeners = new Set<() => void>();
  const route = { params: {} as Record<string, string> };
  const router = {
    state: { matches: [route] },
    navigate: state.navigate,
    subscribe: (_event: string, listener: () => void) => {
      routeListeners.add(listener);
      return () => routeListeners.delete(listener);
    },
  } as unknown as AnyRouter;
  return {
    start: () => {
      stack.defer(startThreadNotifications(testRegistry, router));
    },
    openOtherWindow: () => {
      const other = AtomRegistry.make();
      stack.defer(() => other.dispose());
      other.set(environmentIdsAtom, [fixtures.local]);
      const update = (snapshot: unknown) => other.set(shellAtom(fixtures.local), snapshot);
      update(shell({ projectId: fixtures.personal.id }));
      const otherWindow = new DisposableStack();
      otherWindow.defer(startThreadNotifications(other, router));
      stack.use(otherWindow);
      return { update, close: () => otherWindow.dispose() };
    },
    useProfiles: () => {
      const dispatch = useUiStateStore.getState().dispatchProjectProfile;
      for (const profile of [fixtures.work, fixtures.home]) {
        dispatch({ type: "create", profile });
        stack.defer(() => dispatch({ type: "delete", id: profile.id }));
      }
      stack.defer(() => {
        setNotificationFocus(null);
      });
      setNotificationFocus(fixtures.work.id);
      testRegistry.set(environmentIdsAtom, [fixtures.local, fixtures.remote]);
      for (const id of [fixtures.local, fixtures.remote]) {
        testRegistry.set(shellAtom(id), shell({ projectId: fixtures.personal.id }));
      }
      return dispatch;
    },
    setProjects: (projects: readonly EnvironmentProject[]) =>
      testRegistry.set(projectsAtom, projects),
    setEnvironmentIds: (ids: ReadonlyArray<string>) => testRegistry.set(environmentIdsAtom, ids),
    openThread: (environmentId: string, threadId: string) => {
      route.params = { environmentId, threadId };
      for (const listener of routeListeners) listener();
    },
    changeSettings: () => {
      for (const listener of state.settingsListeners) listener();
    },
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

it.each(["hasPendingApprovals", "hasPendingUserInput"] as const)(
  "badges %s and clears when notifications are disabled",
  async (flag) => {
    await using app = setup();
    app.start();
    state.shells.set("one", shell({ [flag]: true }));
    await drainNotifications();
    expect(state.badge).toHaveBeenLastCalledWith(1);
    const notification = TestNotification.sent[0]!;
    notification.dispatchEvent(new Event("click"));
    expect(state.navigate).toHaveBeenCalledWith({
      to: "/$environmentId/$threadId",
      params: { environmentId: EnvironmentId.make("one"), threadId: "thread" },
    });
    state.mode = "sound";
    app.changeSettings();
    expect(state.badge).toHaveBeenLastCalledWith(0);
    expect(notification.close).toHaveBeenCalled();
  },
);

it.each(["hasPendingApprovals", "hasPendingUserInput"] as const)(
  "notifies once per %s request, not again as queued runs start behind it",
  async (flag) => {
    await using app = setup();
    app.start();
    const waiting = (turnId: string, pendingRequestId: string) =>
      shell({
        [flag]: true,
        pendingRequestId,
        latestTurn: { turnId, state: "running", completedAt: null },
      });
    state.shells.set("one", waiting("turn-1", "request-1"));
    state.shells.set("one", waiting("turn-2", "request-1"));
    state.shells.set("one", waiting("turn-2", "request-2"));
    const title = flag === "hasPendingApprovals" ? "Approval needed" : "Input needed";
    await drainNotifications();
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([title, title]);
  },
);

it("presents completion notifications and sound as soon as the shell completes", async () => {
  await using app = setup();
  state.mode = "notifications-and-sound";
  app.start();
  state.shells.set(
    "one",
    shell({
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:00:01.000Z" },
    }),
  );
  await drainNotifications();
  expect(TestNotification.sent.map((sent) => sent.title)).toEqual(["Thread completed"]);
  expect(state.sound).toHaveBeenCalledWith("completion", expect.any(Function));
});

it.each([
  { client: "desktop app", when: "at startup", bridge: {}, beforeGesture: 1 },
  { client: "browser", when: "on the first gesture", bridge: undefined, beforeGesture: 0 },
])("readies notification sound in the $client $when", async ({ bridge, beforeGesture }) => {
  await using app = setup();
  using _bridge = stubGlobal("desktopBridge", bridge);
  state.mode = "sound";
  app.start();
  expect(state.unlock).toHaveBeenCalledTimes(beforeGesture);
  document.dispatchEvent(new Event("pointerdown"));
  expect(state.unlock).toHaveBeenCalledTimes(beforeGesture + 1);
});

it.each([false, true])(
  "presents one completion when a monitor ends with a final wake (disconnected: %s)",
  async (disconnect) => {
    await using app = setup();
    using _timers = fakeTimers();
    state.mode = "notifications-and-sound";
    app.start();
    const watching = (
      turnId: string,
      turnState: string,
      completedAt: string | null,
      latestRunBackgroundWake: boolean,
      pendingBackgroundTasks: ReadonlyArray<{ taskId: string; kind: "monitor" }>,
    ) => ({
      status: "live",
      snapshot: Option.some({
        threads: [
          {
            ...toV2ThreadShell({
              ...thread,
              latestTurn: { turnId, state: turnState, completedAt },
            }),
            latestRunBackgroundWake,
            pendingBackgroundTasks,
          },
        ],
      }),
    });
    const monitor = [{ taskId: "watch", kind: "monitor" as const }];
    const titles = () => TestNotification.sent.map(({ title }) => title);
    state.shells.set(
      "one",
      watching("turn", "completed", "2026-09-13T07:00:01.000Z", false, monitor),
    );
    await drainNotifications();
    expect(titles()).toEqual(["Thread completed"]);

    state.shells.set("one", watching("wake", "running", null, true, monitor));
    state.shells.set(
      "one",
      watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, monitor),
    );
    await drainNotifications();
    expect(titles()).toEqual(["Thread completed"]);

    // The adapter drains the roster before the final wake starts.
    state.shells.set("one", watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, []));
    await drainNotifications();
    expect(titles()).toEqual(["Thread completed"]);
    if (disconnect) {
      state.shells.set("one", {
        ...watching("wake", "completed", "2026-09-13T07:00:09.000Z", true, []),
        status: "cached",
      });
      vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
      await drainNotifications();
      expect(titles()).toEqual(["Thread completed"]);
    }

    state.shells.set("one", watching("final", "running", null, false, []));
    vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
    state.shells.set("one", watching("final", "completed", "2026-09-13T07:00:11.000Z", false, []));
    await drainNotifications();
    expect(titles()).toEqual(["Thread completed", "Thread completed"]);
    expect(state.sound).toHaveBeenCalledTimes(2);
  },
);

it.each(["hasPendingApprovals", "hasPendingUserInput"] as const)(
  "notifies for offline completion and %s once across reconnects",
  async (flag) => {
    await using app = setup();
    const asking = { id: "asking", hasPendingApprovals: true };
    const offline = { id: "offline", [flag]: true };
    const done = {
      id: "done",
      latestTurn: {
        turnId: "done-turn",
        state: "completed",
        completedAt: "2026-09-13T07:00:00.000Z",
      },
    };
    state.shells.set("one", shell({ id: "working" }, { id: "asking" }, { id: "offline" }, done));
    app.start();
    state.shells.set("one", shell({ id: "working" }, asking, { id: "offline" }, done));
    state.shells.set("one", {
      ...shell({ id: "working" }, asking, { id: "offline" }, done),
      status: "cached",
    });

    const completed = {
      id: "working",
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:05:00.000Z" },
    };
    state.shells.set("one", {
      ...shell(completed, asking, offline, done),
      status: "synchronizing",
    });
    state.shells.set("one", shell(completed, asking, offline, done));

    await drainNotifications();
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([
      "Approval needed",
      "Thread completed",
      flag === "hasPendingApprovals" ? "Approval needed" : "Input needed",
    ]);
    state.shells.set("one", { ...shell(completed, asking, offline, done), status: "cached" });
    state.shells.set("one", shell(completed, asking, offline, done));
    await drainNotifications();
    expect(TestNotification.sent.map(({ title }) => title)).toEqual([
      "Approval needed",
      "Thread completed",
      flag === "hasPendingApprovals" ? "Approval needed" : "Input needed",
    ]);
  },
);

it.each([false, true])(
  "does not replay a notified completion after reconnect (continued: %s)",
  async (continued) => {
    await using app = setup();
    app.start();
    const completed = shell({
      latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:05:00.000Z" },
    });
    state.shells.set("one", completed);
    state.shells.set("one", { ...completed, status: "cached" });
    await drainNotifications();
    expect(TestNotification.sent.map(({ title }) => title)).toEqual(["Thread completed"]);
    state.shells.set("one", continued ? shell() : completed);
    await drainNotifications();
    expect(TestNotification.sent.map(({ title }) => title)).toEqual(["Thread completed"]);
  },
);

it("opening a thread or removing its environment closes only its in-app toasts, and disabling notifications closes the rest", async () => {
  await using app = setup();
  state.inApp = true;
  focused = true;
  state.toast
    .mockReturnValueOnce("one-completed")
    .mockReturnValueOnce("one-approval")
    .mockReturnValueOnce("one-other")
    .mockReturnValueOnce("two-completed");
  state.shells.set("one", shell({}, { id: "other" }));
  app.start();
  const completed = {
    latestTurn: { turnId: "turn", state: "completed", completedAt: "2026-09-13T07:01:00Z" },
  };
  state.shells.set("one", shell(completed, { id: "other" }));
  state.shells.set("one", shell({ ...completed, hasPendingApprovals: true }, { id: "other" }));
  state.shells.set(
    "one",
    shell({ ...completed, hasPendingApprovals: true }, { ...completed, id: "other" }),
  );
  state.shells.set("two", shell(completed));
  await drainNotifications();
  expect(state.toast).toHaveBeenCalledTimes(4);

  app.openThread("one", "thread");
  expect(state.closeToast.mock.calls).toEqual([["one-completed"], ["one-approval"]]);

  app.setEnvironmentIds(["one"]);
  expect(state.closeToast.mock.calls.slice(2)).toEqual([["two-completed"]]);

  state.mode = "off";
  state.inApp = false;
  app.changeSettings();
  expect(state.closeToast.mock.calls.slice(3)).toEqual([["one-other"]]);
});

const completion = (turnId: string, seconds = "01") => ({
  latestTurn: { turnId, state: "completed", completedAt: `2026-09-13T07:00:${seconds}.000Z` },
});

it.each([
  { scope: "member", project: fixtures.app, quiet: false },
  { scope: "overlap", project: fixtures.website, quiet: false },
  { scope: "outside", project: fixtures.personal, quiet: true },
  {
    scope: "unknown",
    project: { ...fixtures.website, environmentId: fixtures.local },
    quiet: false,
  },
  { scope: "projectless", project: { ...fixtures.personal, isScratch: true }, quiet: false },
])(
  "applies Focus to $scope completions while preserving permitted urgent alerts",
  async ({ scope, project, quiet }) => {
    await using app = setup();
    app.useProfiles();
    if (scope === "projectless")
      app.setProjects([{ ...fixtures.personal, isScratch: true }, fixtures.app]);
    state.mode = "notifications-and-sound";
    app.start();
    const update = (change: Partial<typeof thread>) =>
      state.shells.set(project.environmentId, shell({ projectId: project.id, ...change }));
    update(completion("first"));
    await drainNotifications();
    expect(TestNotification.sent).toHaveLength(quiet ? 0 : 1);
    expect(state.sound).toHaveBeenCalledTimes(quiet ? 0 : 1);
    expect(state.badge).toHaveBeenLastCalledWith(1);
    update({ hasPendingApprovals: true });
    update({ hasPendingUserInput: true });
    update({
      latestTurn: { turnId: "failed", state: "error", completedAt: "2026-09-13T07:00:02.000Z" },
    });
    await drainNotifications();
    expect(TestNotification.sent.slice(-3).map(({ title }) => title)).toEqual([
      "Approval needed",
      "Input needed",
      "Thread failed",
    ]);
    expect(state.sound).toHaveBeenCalledTimes(quiet ? 3 : 4);

    state.mode = "off";
    state.inApp = true;
    focused = true;
    app.changeSettings();
    update({ ...completion("snoozed", "03"), snoozed: true });
    update(completion("banner", "04"));
    update({ hasPendingUserInput: true, pendingRequestId: "next" });
    await drainNotifications();
    expect(state.toast).toHaveBeenCalledTimes(quiet ? 1 : 2);
    expect(state.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Input needed" }),
    );
    state.inApp = false;
    app.changeSettings();
    setNotificationFocus(null);
    update(completion("disabled", "05"));
    update({ hasPendingApprovals: true });
    await drainNotifications();
    expect(state.toast).toHaveBeenCalledTimes(quiet ? 1 : 2);
    expect(state.sound).toHaveBeenCalledTimes(quiet ? 3 : 4);
    expect(TestNotification.sent).toHaveLength(quiet ? 3 : 4);
  },
);

it("follows membership edits, never a sidebar switch, and stops focusing a deleted profile", async () => {
  await using app = setup();
  const dispatch = app.useProfiles();
  app.start();
  const update = (seconds: string) =>
    state.shells.set(
      fixtures.local,
      shell({ projectId: fixtures.personal.id, ...completion(seconds, seconds) }),
    );
  dispatch({ type: "select", id: fixtures.home.id });
  update("01");
  await drainNotifications();
  expect(TestNotification.sent).toHaveLength(0);
  dispatch({ type: "set-membership", id: fixtures.work.id, projectKeys: [fixtures.personalKey] });
  update("02");
  await drainNotifications();
  expect(TestNotification.sent).toHaveLength(1);
  dispatch({ type: "set-membership", id: fixtures.work.id, projectKeys: [fixtures.appKey] });
  update("03");
  dispatch({ type: "delete", id: fixtures.work.id });
  expect(readNotificationFocusId()).toBeNull();
  update("04");
  await drainNotifications();
  expect(TestNotification.sent).toHaveLength(2);
});

it("claims one delivery across two windows, even when one reconnects after Focus ends", async () => {
  await using app = setup();
  app.useProfiles();
  state.mode = "notifications-and-sound";
  app.start();
  const { update: other, close } = app.openOtherWindow();
  const first = (snapshot: unknown) => state.shells.set(fixtures.local, snapshot);
  const outside = { projectId: fixtures.personal.id };
  const done = shell({ ...outside, ...completion("quiet") });
  other({ ...done, status: "cached" });
  first(done);
  await drainNotifications();
  setNotificationFocus(null);
  other(done);
  first({ ...done, status: "cached" });
  first(done);
  await drainNotifications();
  expect(TestNotification.sent).toHaveLength(0);
  expect(state.sound).not.toHaveBeenCalled();

  const approval = shell({ ...outside, hasPendingApprovals: true });
  first(approval);
  other(approval);
  await drainNotifications();
  expect(TestNotification.sent.map(({ title }) => title)).toEqual(["Approval needed"]);
  const allowed = shell({ ...outside, ...completion("allowed", "02") });
  first({ ...approval, status: "cached" });
  other(allowed);
  await drainNotifications();
  first(allowed);
  await drainNotifications();
  expect(TestNotification.sent.map(({ title }) => title)).toEqual([
    "Approval needed",
    "Thread completed",
  ]);
  expect(state.sound).toHaveBeenCalledTimes(2);

  const input = shell({ ...outside, hasPendingUserInput: true });
  other(input);
  close();
  first(input);
  await drainNotifications();
  expect(TestNotification.sent.map(({ title }) => title)).toEqual([
    "Approval needed",
    "Thread completed",
    "Input needed",
  ]);
});

it("does not release a quiet background completion when Focus ends during the grace period", async () => {
  await using app = setup();
  using _timers = fakeTimers();
  app.useProfiles();
  app.start();
  const wake = {
    ...toV2ThreadShell({ ...thread, projectId: fixtures.personal.id, ...completion("wake") }),
    latestRunBackgroundWake: true,
  };
  state.shells.set(fixtures.local, { status: "live", snapshot: Option.some({ threads: [wake] }) });
  setNotificationFocus(null);
  vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
  await drainNotifications();
  expect(TestNotification.sent).toHaveLength(0);
  expect(state.badge).toHaveBeenLastCalledWith(1);
});

it("keeps desktop permission and sound preferences independent of Focus", async () => {
  await using app = setup();
  app.useProfiles();
  TestNotification.permission = "denied";
  app.start();
  state.shells.set(fixtures.local, shell({ projectId: fixtures.app.id, ...completion("inside") }));
  state.shells.set(
    fixtures.local,
    shell({ projectId: fixtures.personal.id, hasPendingApprovals: true }),
  );
  await drainNotifications();
  expect(TestNotification.sent).toHaveLength(0);
  expect(state.sound).not.toHaveBeenCalled();
  expect(state.badge).toHaveBeenLastCalledWith(0);
  state.mode = "sound";
  app.changeSettings();
  state.shells.set(
    fixtures.local,
    shell({ projectId: fixtures.personal.id, hasPendingUserInput: true }),
  );
  await drainNotifications();
  expect(state.sound).toHaveBeenCalledExactlyOnceWith("input", expect.any(Function));
  expect(TestNotification.sent).toHaveLength(0);
});

const FAILED = { turnId: "turn", state: "error", completedAt: "2026-09-13T07:00:01.000Z" };
const ALERTS = {
  completion: { title: "Thread completed", change: completion("turn") },
  failed: { title: "Thread failed", change: { latestTurn: FAILED } },
  approval: { title: "Approval needed", change: { hasPendingApprovals: true } },
  input: { title: "Input needed", change: { hasPendingUserInput: true } },
  limited: {
    title: "Usage limit reached",
    change: { latestTurn: FAILED, lastErrorClass: "usage_limit" },
  },
  request: { title: "Guest request", change: { pendingGuestMessageCount: 1 } },
} satisfies Record<NotificationState, { title: string; change: Partial<typeof thread> }>;
const mute = (...muted: NotificationState[]) => {
  state.states = {
    ...DEFAULT_CLIENT_SETTINGS.notificationStates,
    ...Object.fromEntries(muted.map((name) => [name, false])),
  };
};

it.each(Object.keys(ALERTS) as NotificationState[])(
  "keeps only %s quiet when it is turned off, in every channel",
  async (muted) => {
    await using app = setup();
    mute(muted);
    state.mode = "notifications-and-sound";
    const alerts = Object.entries(ALERTS);
    const calm = shell(...alerts.map(([id]) => ({ id })));
    const alerting = shell(...alerts.map(([id, { change }]) => ({ id, ...change })));
    const heard = alerts.filter(([id]) => id !== muted).map(([, { title }]) => title);
    state.shells.set("one", calm);
    state.shells.set("two", calm);
    app.start();
    state.shells.set("one", alerting);
    await drainNotifications();
    expect(TestNotification.sent.map(({ title }) => title)).toEqual(heard);
    expect(state.sound).toHaveBeenCalledTimes(heard.length);
    expect(state.badge).toHaveBeenLastCalledWith(heard.length);

    state.mode = "off";
    state.inApp = true;
    focused = true;
    app.changeSettings();
    state.shells.set("two", alerting);
    await drainNotifications();
    expect(state.toast.mock.calls.map(([toast]) => toast.title)).toEqual(heard);
  },
);

it("drops an alert and its loading sound when the state is turned off first", async () => {
  await using app = setup();
  state.mode = "notifications-and-sound";
  app.start();
  state.shells.set("one", shell(ALERTS.approval.change));
  await drainNotifications();
  const shouldPlay: () => boolean = state.sound.mock.calls[0]![1];
  expect(shouldPlay()).toBe(true);

  const { promise, resolve } = Promise.withResolvers<void>();
  const held = navigator.locks.request(NOTIFICATION_RECEIPTS_KEY, () => promise);
  state.shells.set("two", shell(ALERTS.approval.change));
  mute("approval");
  resolve();
  await held;
  await drainNotifications();
  expect(shouldPlay()).toBe(false);
  expect(TestNotification.sent).toHaveLength(1);
  expect(state.sound).toHaveBeenCalledTimes(1);
  expect(state.badge).toHaveBeenLastCalledWith(1);
});

it.each([
  { change: "off during", before: [], during: ["completion"] },
  { change: "back on during", before: ["completion"], during: [] },
] satisfies { change: string; before: NotificationState[]; during: NotificationState[] }[])(
  "stays quiet when completions turn $change a background completion's grace",
  async ({ before, during }) => {
    await using app = setup();
    using _timers = fakeTimers();
    mute(...before);
    app.start();
    const wake = {
      ...toV2ThreadShell({ ...thread, ...completion("wake") }),
      latestRunBackgroundWake: true,
    };
    state.shells.set("one", { status: "live", snapshot: Option.some({ threads: [wake] }) });
    mute(...during);
    vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
    await drainNotifications();
    expect(TestNotification.sent).toHaveLength(0);
  },
);

it("still announces what a turned-off request would hide", async () => {
  await using app = setup();
  mute("approval", "request");
  app.start();
  const titles = () => TestNotification.sent.map(({ title }) => title);
  const guest = { pendingGuestMessageCount: 1 };
  state.shells.set("one", shell(guest));
  state.shells.set("one", shell({ ...guest, ...completion("turn") }));
  await drainNotifications();
  expect(titles()).toEqual(["Thread completed"]);

  registry.set(subagentRequestsAtom, new Map([["thread", "approval"]]));
  // Each question keeps its own ID instead of the subagent request's missing one.
  for (const pendingRequestId of ["question-1", "question-2"]) {
    state.shells.set("two", shell({ hasPendingUserInput: true, pendingRequestId }));
  }
  await drainNotifications();
  expect(titles()).toEqual(["Thread completed", "Input needed", "Input needed"]);
});

it.each([false, true])(
  "does not replay earlier alerts when a state is turned on or off (disconnected: %s)",
  async (disconnected) => {
    await using app = setup();
    mute("approval");
    const waiting = (turnId: string, pendingRequestId: string) =>
      shell({
        hasPendingApprovals: true,
        pendingRequestId,
        latestTurn: { turnId, state: "running", completedAt: null },
      });
    const done = shell({ ...completion("turn"), pendingGuestMessageCount: 1 });
    state.shells.set("two", done);
    app.start();
    state.shells.set("one", waiting("turn-1", "request-1"));
    if (disconnected) {
      state.shells.set("one", { ...waiting("turn-1", "request-1"), status: "cached" });
      state.shells.set("two", { ...done, status: "cached" });
    }
    mute("request");
    app.changeSettings();
    state.shells.set("one", waiting("turn-2", "request-1"));
    state.shells.set("two", shell({ ...completion("turn"), pendingGuestMessageCount: 1 }));
    await drainNotifications();
    expect(TestNotification.sent).toHaveLength(0);

    state.shells.set("one", waiting("turn-2", "request-2"));
    await drainNotifications();
    expect(TestNotification.sent.map(({ title }) => title)).toEqual(["Approval needed"]);
  },
);

it("keeps a background completion's grace when another state changes, even offline", async () => {
  await using app = setup();
  using _timers = fakeTimers();
  app.start();
  const wake = {
    ...toV2ThreadShell({ ...thread, ...completion("wake") }),
    latestRunBackgroundWake: true,
  };
  const live = { status: "live", snapshot: Option.some({ threads: [wake] }) };
  state.shells.set("one", live);
  state.shells.set("one", { ...live, status: "cached" });
  mute("failed");
  app.changeSettings();
  vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
  await drainNotifications();
  expect(TestNotification.sent).toHaveLength(0);
  state.shells.set("one", live);
  vi.advanceTimersByTime(RELEASED_COMPLETION_GRACE_MS);
  await drainNotifications();
  expect(TestNotification.sent.map(({ title }) => title)).toEqual(["Thread completed"]);
});
