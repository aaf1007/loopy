import { ThreadId } from "@t3tools/contracts";
import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { projectSelection } from "@t3tools/client-runtime/state/project-profiles";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { PROJECT_PROFILES_KEY, PROJECT_PROFILE_WINDOW_KEY } from "./projectProfileStorage";
import {
  legacyProjectCwdPreferenceKey,
  markThreadUnread,
  markThreadVisited,
  parsePersistedState,
  PERSISTED_STATE_KEY,
  type PersistedUiState,
  persistState,
  reorderProjects,
  resolveProjectExpanded,
  setProjectExpanded,
  type UiState,
} from "./uiStateStore";

function makeUiState(overrides: Partial<UiState> = {}): UiState {
  return {
    projectExpandedById: {},
    projectOrder: [],
    sidebarProjectScopeKeys: [],
    threadLastVisitedAtById: {},
    defaultAdvertisedEndpointKey: null,
    pullRequestMergeMethod: "merge",
    ...overrides,
  };
}

describe("uiStateStore pure functions", () => {
  it("stores server timestamps without moving visit state backwards", () => {
    const threadId = ThreadId.make("thread-1");
    const initialState = makeUiState();
    const visited = markThreadVisited(initialState, threadId, "2026-02-25T12:30:00.700Z");

    expect(visited.threadLastVisitedAtById[threadId]).toBe("2026-02-25T12:30:00.700Z");
    expect(markThreadVisited(visited, threadId, "2026-02-25T12:30:00.000Z")).toBe(visited);
    expect(markThreadVisited(visited, threadId, "not-a-date")).toBe(visited);
  });

  it("marks a completed thread unread using the server completion timestamp", () => {
    const threadId = ThreadId.make("thread-1");
    const initialState = makeUiState({
      threadLastVisitedAtById: {
        [threadId]: "2026-02-25T12:35:00.000Z",
      },
    });

    const next = markThreadUnread(initialState, threadId, "2026-02-25T12:30:00.000Z");

    expect(next.threadLastVisitedAtById[threadId]).toBe("2026-02-25T12:29:59.999Z");
    expect(markThreadUnread(next, threadId, null)).toBe(next);
  });

  it("resolves project expansion from logical, physical, and legacy preference keys", () => {
    const physicalKey = "environment:/repo/project";
    const legacyKey = legacyProjectCwdPreferenceKey("/repo/project");

    expect(resolveProjectExpanded({ logical: false, [physicalKey]: true }, ["logical"])).toBe(
      false,
    );
    expect(resolveProjectExpanded({ [physicalKey]: false }, ["new-logical", physicalKey])).toBe(
      false,
    );
    expect(resolveProjectExpanded({ [legacyKey]: false }, ["new-logical", legacyKey])).toBe(false);
    expect(resolveProjectExpanded({}, ["new-logical"])).toBe(true);
  });

  it("sets expansion for every stable key belonging to a logical project", () => {
    const initialState = makeUiState();
    const keys = ["logical", "environment-a:/repo", "environment-b:/repo"];

    const next = setProjectExpanded(initialState, keys, false);

    expect(next.projectExpandedById).toEqual({
      logical: false,
      "environment-a:/repo": false,
      "environment-b:/repo": false,
    });
    expect(setProjectExpanded(next, keys, false)).toBe(next);
  });

  it("moves grouped project members together", () => {
    const keyALocal = "env-local:proj-a";
    const keyARemote = "env-remote:proj-a";
    const keyB = "env-local:proj-b";
    const keyC = "env-local:proj-c";
    const currentOrder = [keyALocal, keyARemote, keyB, keyC];

    const next = reorderProjects(makeUiState(), currentOrder, [keyALocal, keyARemote], [keyC]);

    expect(next.projectOrder).toEqual([keyB, keyC, keyALocal, keyARemote]);
  });
});

describe("parsePersistedState", () => {
  it("hydrates raw UI-owned state without server entities", () => {
    const parsed = parsePersistedState({
      projectExpandedById: {
        logical: false,
        invalid: "no" as unknown as boolean,
      },
      projectOrder: ["physical-b", "", "physical-a", "physical-b"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
        invalid: "not-a-date",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
    });

    expect(parsed).toEqual({
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarProjectScopeKeys: [],
      pullRequestMergeMethod: "merge",
    });
  });

  it("keeps a persisted fast-forward merge method", () => {
    expect(
      parsePersistedState({ pullRequestMergeMethod: "fast-forward" }).pullRequestMergeMethod,
    ).toBe("fast-forward");
  });

  it("migrates legacy CWD project preferences into local alias keys", () => {
    const parsed = parsePersistedState({
      collapsedProjectCwds: ["/repo/b"],
      expandedProjectCwds: ["/repo/a"],
      projectOrderCwds: ["/repo/b", "/repo/a"],
    });
    const projectAKey = legacyProjectCwdPreferenceKey("/repo/a");
    const projectBKey = legacyProjectCwdPreferenceKey("/repo/b");

    expect(parsed.projectOrder).toEqual([projectBKey, projectAKey]);
    expect(resolveProjectExpanded(parsed.projectExpandedById, [projectAKey])).toBe(true);
    expect(resolveProjectExpanded(parsed.projectExpandedById, [projectBKey])).toBe(false);
    expect(resolveProjectExpanded(parsed.projectExpandedById, ["unknown"])).toBe(true);
  });
});

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    clear: () => {
      store.clear();
    },
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe("uiStateStore persistence", () => {
  let localStorageStub: Storage;

  beforeEach(() => {
    localStorageStub = createLocalStorageStub();
    vi.stubGlobal("window", { localStorage: localStorageStub });
    vi.stubGlobal("localStorage", localStorageStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("persists raw UI preferences including thread visit markers", () => {
    const state = makeUiState({
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
    });

    persistState(state);

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;
    expect(persisted).toEqual({
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarProjectScopeKeys: [],
      sidebarProjectScopeKey: null,
      pullRequestMergeMethod: "merge",
    });
    expect(parsePersistedState(persisted)).toEqual({
      ...state,
    });
  });

  it("restores the sidebar project scope across reloads", () => {
    const keys = ["github.com/pingdotgg/t3code", "github.com/pingdotgg/uploadthing"];
    persistState(makeUiState({ sidebarProjectScopeKeys: keys }));

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;

    expect(parsePersistedState(persisted).sidebarProjectScopeKeys).toEqual(keys);
  });

  it("keeps a single-project scope readable by older clients", () => {
    persistState(makeUiState({ sidebarProjectScopeKeys: ["github.com/pingdotgg/t3code"] }));

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;

    expect(persisted.sidebarProjectScopeKey).toBe("github.com/pingdotgg/t3code");
  });

  it("keeps legacy projects omitted from the expanded list collapsed across a save and reload", () => {
    const projectAKey = legacyProjectCwdPreferenceKey("/repo/a");
    const projectBKey = legacyProjectCwdPreferenceKey("/repo/b");
    const migrated = parsePersistedState({ expandedProjectCwds: ["/repo/a"] });
    expect(resolveProjectExpanded(migrated.projectExpandedById, [projectBKey])).toBe(false);

    persistState({ ...migrated, pullRequestMergeMethod: "squash" });
    const reloaded = parsePersistedState(
      JSON.parse(localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}") as PersistedUiState,
    );

    expect(resolveProjectExpanded(reloaded.projectExpandedById, [projectAKey])).toBe(true);
    expect(resolveProjectExpanded(reloaded.projectExpandedById, [projectBKey])).toBe(false);
  });

  it("restores a single-project scope saved before multi-project filtering", () => {
    expect(
      parsePersistedState({ sidebarProjectScopeKey: "github.com/pingdotgg/t3code" })
        .sidebarProjectScopeKeys,
    ).toEqual(["github.com/pingdotgg/t3code"]);
  });
});

describe("project profile persistence", () => {
  const { work, home, websiteKey, appKey } = projectProfileFixtures();

  async function openWindow(localStorage: Storage, sessionStorage = createLocalStorageStub()) {
    vi.resetModules();
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage, sessionStorage }));
    const { useUiStateStore } = await import("./uiStateStore");
    return useUiStateStore.getState;
  }

  afterEach(() => {
    window.dispatchEvent(new Event("beforeunload"));
    vi.unstubAllGlobals();
  });

  it("round-trips overlapping definitions, window selection and independent sidebar views", async () => {
    const local = createLocalStorageStub();
    const session = createLocalStorageStub();
    const first = await openWindow(local, session);
    const { dispatchProjectProfile: dispatch, setProjectProfileView } = first();
    dispatch({ type: "create", profile: work });
    dispatch({ type: "create", profile: home });
    dispatch({ type: "select", id: work.id });
    dispatch({ type: "rename", id: work.id, name: "  Desktop  " });
    dispatch({ type: "recolor", id: work.id, color: "violet" });
    dispatch({ type: "set-icon", id: work.id, icon: "music" });
    dispatch({ type: "reorder", id: home.id, toIndex: 0 });
    const workView = {
      expandedById: { [websiteKey]: false },
      scrollTop: 91,
      anchor: { rowKey: "row", offset: 1 },
    };
    const homeView = { expandedById: { [websiteKey]: true }, scrollTop: 14 };
    setProjectProfileView(work.id, workView);
    setProjectProfileView(home.id, homeView);
    first().setPullRequestMergeMethod("squash");
    window.dispatchEvent(new Event("beforeunload"));

    const second = await openWindow(local);
    expect(projectSelection(second()).kind).toBe("all");
    expect(second().projectProfileViews.size).toBe(0);
    second().dispatchProjectProfile({ type: "select", id: home.id });
    expect(second().activeProjectProfileId).toBe(home.id);
    expect(second().recentProjectProfileIds).toEqual([home.id, null]);
    window.dispatchEvent(new Event("beforeunload"));

    const reloaded = await openWindow(local, session);
    expect(reloaded().projectProfiles).toEqual([
      home,
      { ...work, name: "Desktop", color: "violet", icon: "music" },
    ]);
    expect(reloaded().pullRequestMergeMethod).toBe("squash");
    expect(reloaded().activeProjectProfileId).toBe(work.id);
    expect(reloaded().recentProjectProfileIds).toEqual([work.id, null]);
    expect(reloaded().projectProfileViews).toEqual(
      new Map([
        [home.id, homeView],
        [work.id, workView],
      ]),
    );
    reloaded().dispatchProjectProfile({ type: "select", id: home.id });
    reloaded().dispatchProjectProfile({ type: "delete", id: home.id });
    expect(projectSelection(reloaded())).toEqual({ kind: "all" });
    expect(reloaded().projectProfileViews.has(home.id)).toBe(false);
    expect(reloaded().recentProjectProfileIds).toEqual([null, work.id]);
    expect(reloaded().projectProfiles[0]?.projectKeys).toEqual([appKey, websiteKey]);
    expect(reloaded().projectOrder).toEqual([]);
    expect(reloaded().threadLastVisitedAtById).toEqual({});
  });

  it("shares saved appearance, isolating previews and selection across two renderer stores", async () => {
    const local = createLocalStorageStub();
    local.setItem("t3code:theme", "iris");
    local.setItem("t3code:theme-halves:v1", JSON.stringify({ light: "carbon" }));
    const session = createLocalStorageStub();
    const first = await openWindow(local, session);
    const firstWindow = window;
    const firstTheme = await import("./hooks/useTheme");
    const firstAppearance = await import("./profileAppearance");
    const { dispatchProjectProfile: dispatch } = first();
    dispatch({ type: "create", profile: work });
    dispatch({ type: "create", profile: home });
    dispatch({ type: "select", id: work.id });
    expect(firstTheme.getThemeSnapshot()).toMatchObject({
      theme: "iris",
      themeHalves: { light: "carbon" },
    });
    const saved = { theme: "ocean", accent: "ember", sidebarOtter: "bolt", sidebarScene: "aurora" };
    dispatch({ type: "set-appearance", id: work.id, appearance: saved });
    dispatch({ type: "set-appearance", id: home.id, appearance: { theme: "grove" } });
    dispatch({ type: "recolor", id: work.id, color: "pink" });
    const second = await openWindow(local);
    const secondTheme = await import("./hooks/useTheme");
    const secondAppearance = await import("./profileAppearance");
    second().dispatchProjectProfile({ type: "select", id: home.id });
    expect(secondTheme.getThemeSnapshot().theme).toBe("grove");
    expect(firstTheme.getThemeSnapshot()).toMatchObject({ theme: "ocean", themeHalves: null });
    secondAppearance.previewProfileAppearance({ theme: "ember", sidebarOtter: "pip" });
    expect(secondTheme.getThemeSnapshot().theme).toBe("ember");
    expect(firstAppearance.getProfileAppearance()).toEqual(saved);
    second().dispatchProjectProfile({ type: "select", id: work.id });
    expect(secondAppearance.getProfileAppearance()).toEqual(saved);
    second().dispatchProjectProfile({
      type: "set-appearance",
      id: work.id,
      appearance: { theme: "otter" },
    });
    vi.stubGlobal("window", firstWindow);
    firstWindow.dispatchEvent(Object.assign(new Event("storage"), { key: PROJECT_PROFILES_KEY }));
    expect(firstTheme.getThemeSnapshot().theme).toBe("otter");
    firstAppearance.previewProfileAppearance({ theme: "grove" });
    expect(secondTheme.getThemeSnapshot().theme).toBe("otter");
    const reloaded = await openWindow(local, session);
    const reloadedTheme = await import("./hooks/useTheme");
    expect(reloadedTheme.getThemeSnapshot().theme).toBe("otter");
    expect(reloaded().projectProfiles[0]?.color).toBe("pink");
    reloaded().dispatchProjectProfile({ type: "delete", id: work.id });
    expect(reloadedTheme.getThemeSnapshot()).toMatchObject({
      theme: "iris",
      themeHalves: { light: "carbon" },
    });
    expect(local.getItem("t3code:theme")).toBe("iris");
  });

  it("preserves the legacy manual scope and preferences despite damaged profile storage", async () => {
    const local = createLocalStorageStub();
    const session = createLocalStorageStub();
    local.setItem(
      "t3code:renderer-state:v8",
      JSON.stringify({
        sidebarProjectScopeKey: websiteKey,
        projectOrder: ["b", "a"],
        threadLastVisitedAtById: { thread: "2026-02-25T12:35:00.000Z" },
        defaultAdvertisedEndpointKey: "endpoint",
      }),
    );
    local.setItem(
      PROJECT_PROFILES_KEY,
      JSON.stringify([
        null,
        { ...work, color: "bad" },
        { ...work, name: "  " },
        { ...work, projectKeys: ["missing", "", "missing"] },
        work,
        home,
      ]),
    );
    session.setItem(PROJECT_PROFILE_WINDOW_KEY, "{");
    const state = await openWindow(local, session);
    expect(projectSelection(state())).toEqual({ kind: "manual", projectKeys: [websiteKey] });
    expect(state().projectProfiles).toEqual([{ ...work, projectKeys: ["missing"] }, home]);
    state().dispatchProjectProfile({ type: "select", id: work.id });
    state().setSidebarProjectScopeKeys([appKey, websiteKey]);
    expect(state().activeProjectProfileId).toBeNull();
    expect(state().projectProfiles[0]?.projectKeys).toEqual(["missing"]);
    window.dispatchEvent(new Event("beforeunload"));
    local.setItem(PROJECT_PROFILES_KEY, "invalid json");
    const reloaded = await openWindow(local, session);
    expect(reloaded().projectProfiles).toEqual([]);
    expect(reloaded().sidebarProjectScopeKeys).toEqual([appKey, websiteKey]);
    expect(reloaded().projectOrder).toEqual(["b", "a"]);
    expect(reloaded().threadLastVisitedAtById).toEqual({ thread: "2026-02-25T12:35:00.000Z" });
    expect(reloaded().defaultAdvertisedEndpointKey).toBe("endpoint");
  });

  it("drops stale IDs and responds to other windows' edits without switching profiles", async () => {
    const local = createLocalStorageStub();
    const session = createLocalStorageStub();
    local.setItem(PROJECT_PROFILES_KEY, JSON.stringify([work, home]));
    session.setItem(
      PROJECT_PROFILE_WINDOW_KEY,
      JSON.stringify({
        activeProjectProfileId: "gone",
        sidebarProjectScopeKeys: [],
        views: [
          ["gone", { expandedById: {}, scrollTop: 3 }],
          [work.id, { scrollTop: -1 }],
        ],
      }),
    );
    const state = await openWindow(local, session);
    expect(projectSelection(state())).toEqual({ kind: "all" });
    expect(state().projectProfileViews.size).toBe(0);
    state().dispatchProjectProfile({ type: "select", id: work.id });
    local.setItem(PROJECT_PROFILES_KEY, JSON.stringify([work]));
    state().dispatchProjectProfile({ type: "recolor", id: work.id, color: "red" });
    expect(state().projectProfiles).toEqual([{ ...work, color: "red" }]);
    const update = (profiles: unknown) => {
      local.setItem(PROJECT_PROFILES_KEY, JSON.stringify(profiles));
      window.dispatchEvent(Object.assign(new Event("storage"), { key: PROJECT_PROFILES_KEY }));
    };
    update([{ ...work, name: "Renamed" }]);
    expect(state().activeProjectProfileId).toBe(work.id);
    expect(state().projectProfiles[0]?.name).toBe("Renamed");
    update([]);
    expect(projectSelection(state())).toEqual({ kind: "all" });
  });
});
