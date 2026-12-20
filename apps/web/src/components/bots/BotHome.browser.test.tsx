import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import {
  ThreadId,
  type AuthSessionState,
  type BotDirectory,
  type BotSummary,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Option from "effect/Option";
import { Atom, AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; importing it here keeps its first transform out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { botTeamStorageKey } from "~/projectProfileStorage";
import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { environmentSession } from "~/state/session";
import { useUiStateStore } from "~/uiStateStore";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  SCRATCH_PROJECT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { act, render } from "../../../test/render";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const BOT_ID = "6f9f3b8e-2d4c-4b7a-9e1f-0c5d2a7b8e41";
const scout = (homeThreadId: ThreadId | null): BotSummary => ({
  id: BOT_ID,
  revision: 1,
  name: "Jira Scout",
  avatar: "Scout",
  enabled: true,
  modelSelection: null,
  pending: 0,
  toolCount: 0,
  needsReview: false,
  homeThreadId,
});
const directory = (homeThreadId: ThreadId | null): BotDirectory => ({
  bots: [scout(homeThreadId)],
  connectors: [],
});

const { work, home: personal } = projectProfileFixtures();
const release = { ...scout(null), id: "5e3271f5-6b1f-47fd-9d95-f1d165ef04c3", name: "Release" };
const shared = { environmentId: ENVIRONMENT_ID, botId: BOT_ID };
const releaseRef = { environmentId: ENVIRONMENT_ID, botId: release.id };

function installProfiles(activeId: string | null = work.id) {
  const dispatch = useUiStateStore.getState().dispatchProjectProfile;
  for (const profile of [work, personal]) {
    dispatch({
      type: "create",
      profile: { ...profile, projectKeys: [`${ENVIRONMENT_ID}:/workspace/render`] },
    });
    localStorage.setItem(botTeamStorageKey(profile.id), JSON.stringify([shared]));
  }
  dispatch({ type: "select", id: activeId });
  return {
    select: (id: string) => act(() => dispatch({ type: "select", id })),
    [Symbol.dispose]() {
      for (const { id } of [work, personal]) dispatch({ type: "delete", id });
    },
  };
}

async function renderApp(initialEntry: string, settings: Partial<ClientSettings> = {}) {
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...settings,
  });
  await page.viewport(1360, 880);
  const router = getRouter(createMemoryHistory({ initialEntries: [initialEntry] }));
  await router.load();
  const app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  return {
    router,
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      // AppRoot shares the shell cache. A previous Home would hide this fixture's draft.
      appAtomRegistry.reset();
      style.remove();
    },
  };
}

const sidebarRow = (threadId: ThreadId) =>
  document.querySelector(`[data-thread-item="${ENVIRONMENT_ID}:${threadId}"]`);

const home: FakeThread = {
  ...threadWithHistory("bot-home", 1),
  title: "What should I flag at stand-up?",
  projectId: SCRATCH_PROJECT_ID,
  bot: { id: BOT_ID, home: true, revision: 1, projectId: null },
};
const projectWork: FakeThread = {
  ...threadWithHistory("bot-project-work", 1),
  title: "Review the sidebar changes",
  bot: { id: BOT_ID, home: false, revision: 1, projectId: PROJECT_ID },
};

it("opens a bot's one Home from Bots while thread lists leave it out", async () => {
  const scratchNote: FakeThread = {
    ...threadWithHistory("scratch-note", 1),
    title: "Scratch note",
    projectId: SCRATCH_PROJECT_ID,
  };
  using _environment = installFakeEnvironment([home, projectWork, scratchNote], {
    bots: directory(home.id),
  });
  using profiles = installProfiles(null);
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);

  const openHome = page.getByRole("button", { name: "Open Jira Scout Home" });
  await expect.element(openHome).toBeVisible();
  // Work the bot did in a project stays under that project; Threads keeps other chats.
  await expect.element(page.getByText("Scratch note", { exact: true })).toBeVisible();
  expect(sidebarRow(projectWork.id)).not.toBeNull();
  expect(sidebarRow(scratchNote.id)).not.toBeNull();
  expect(sidebarRow(home.id)).toBeNull();

  await profiles.select(work.id);
  await userEvent.click(openHome);
  await expect
    .element(page.getByRole("button", { name: "Thread actions for Jira Scout" }))
    .toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${home.id}`);
  await expect.element(openHome).toHaveAttribute("aria-current", "page");
  await expect.element(page.getByText("Home · No project").first()).toBeVisible();
  expect(sidebarRow(home.id)).toBeNull();

  await app.router.navigate({ href: `/${ENVIRONMENT_ID}/${projectWork.id}` });
  await profiles.select(personal.id);
  await expect
    .element(page.getByRole("button", { name: "Bot settings" }))
    .toHaveTextContent("Jira Scout");
  await expect.element(page.getByRole("button", { name: "Choose bot" })).not.toBeInTheDocument();
  await userEvent.click(openHome);
  await expect.element(page.getByText("Answer 0 for bot-home.")).toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${home.id}`);

  expect(page.getByText("Add project script", { exact: true }).elements()).toHaveLength(0);
  expect(page.getByText("Open in editor", { exact: true }).elements()).toHaveLength(0);
  await userEvent.click(page.getByRole("button", { name: "Thread actions for Jira Scout" }));
  await expect.element(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
  for (const name of [
    "Pin thread",
    "Settle thread",
    "Rename thread",
    "Archive thread",
    "New thread on main",
    "Project settings",
  ]) {
    expect(page.getByRole("menuitem", { name }).elements()).toHaveLength(0);
  }
});

it("leaves a bot's Home out of the Inbox layout too", async () => {
  using _environment = installFakeEnvironment([home, projectWork], { bots: directory(home.id) });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });

  await expect.element(page.getByRole("button", { name: "Open Jira Scout Home" })).toBeVisible();
  await vi.waitFor(() => expect(sidebarRow(projectWork.id)).not.toBeNull());
  expect(sidebarRow(home.id)).toBeNull();
});

it("keeps an unsent Home draft behind its bot across a reload", async () => {
  using _environment = installFakeEnvironment([], { bots: directory(null) });
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  const draftId = DraftId.make("draft-bot-home");
  // As a reload restores it: a Home draft with text that was never sent.
  initial.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, SCRATCH_PROJECT_ID), draftId, {
    threadId: ThreadId.make("bot-home-draft"),
    bot: { id: BOT_ID, home: true },
  });
  initial.setPrompt(draftId, "Plan my week");
  const projectDraftId = DraftId.make("draft-project");
  initial.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), projectDraftId, {
    threadId: ThreadId.make("project-draft"),
  });
  initial.setPrompt(projectDraftId, "Fix the flaky login test");

  using profiles = installProfiles();
  await using app = await renderApp(`/draft/${projectDraftId}`);
  const openHome = page.getByRole("button", { name: "Open Jira Scout Home" });
  await expect.element(openHome).toBeVisible();
  const drafts = page.getByTestId("sidebar-draft-row");
  await expect.element(drafts).toHaveAccessibleName(/^Fix the flaky login test, Unsent draft/);
  expect(drafts.elements()).toHaveLength(1);

  await userEvent.click(openHome);
  await expect
    .element(
      page.getByText(
        "Your ongoing chat with Jira Scout. Work it starts in a project shows under Projects.",
      ),
    )
    .toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/draft/${draftId}`);
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Plan my week");
  await expect.element(openHome).toHaveAttribute("aria-current", "page");
  expect(drafts.elements()).toHaveLength(1);

  await app.router.navigate({ href: `/draft/${projectDraftId}` });
  await profiles.select(personal.id);
  await userEvent.click(openHome);
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Plan my week");
  expect(app.router.state.location.pathname).toBe(`/draft/${draftId}`);
  expect(Object.keys(useComposerDraftStore.getState().draftThreadsByThreadKey)).toHaveLength(2);
});

it("edits a team independently of the active profile and never rebinds a draft on a profile switch", async () => {
  using _environment = installFakeEnvironment([], {
    bots: { bots: [scout(null), release], connectors: [] },
  });
  using profiles = installProfiles();
  const initial = useComposerDraftStore.getState();
  using _store = { [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true) };
  const draftId = DraftId.make("team-draft");
  initial.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
    threadId: ThreadId.make("team-thread"),
  });
  initial.setPrompt(draftId, "Prepare notes");
  await using app = await renderApp("/settings/chat");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const menuItem = (name: RegExp) => page.getByRole("menuitem", { name });
  const team = (id: string) => JSON.parse(localStorage.getItem(botTeamStorageKey(id)) ?? "[]");
  await userEvent.click(button("Add bot"));
  await userEvent.click(menuItem(/^Release/));
  await userEvent.click(button("Move Release up"));
  expect(team(work.id)).toEqual([releaseRef, shared]);
  await userEvent.click(button("Remove Jira Scout"));
  expect(team(work.id)).toEqual([releaseRef]);
  await userEvent.click(page.getByRole("combobox", { name: "Profile" }));
  await userEvent.click(page.getByRole("option", { name: personal.name }));
  await expect.element(button("Remove Jira Scout")).toBeVisible();
  expect(team(personal.id)).toEqual([shared]);
  expect(useUiStateStore.getState().activeProjectProfileId).toBe(work.id);

  await app.router.navigate({ href: `/draft/${draftId}` });
  await expect.element(button("Open Release Home")).toBeVisible();
  await expect.element(button("Open Jira Scout Home")).not.toBeInTheDocument();
  await userEvent.click(button("All bots"));
  await expect.element(button("Open Jira Scout Home")).toBeVisible();
  await userEvent.click(button("Profile team"));
  await userEvent.click(button("Choose bot"));
  await expect.element(menuItem(/^Jira Scout/)).not.toBeInTheDocument();
  await userEvent.click(menuItem(/^Release/));
  const chosen = () => initial.getDraftSession(draftId)?.bot;
  expect(chosen()).toEqual({ id: release.id, home: false });
  await profiles.select(personal.id);
  await expect.element(button("Open Jira Scout Home")).toBeVisible();
  await expect.element(button("Choose bot")).toHaveTextContent("Release");
  await userEvent.click(button("Choose bot"));
  await expect.element(menuItem(/^Jira Scout/)).toBeVisible();
  await expect.element(menuItem(/^Release/)).not.toBeInTheDocument();
  await userEvent.click(menuItem(/^No bot/));
  expect(chosen()).toBeUndefined();
  await userEvent.click(button("Choose bot"));
  await userEvent.click(menuItem(/^All bots/));
  await userEvent.click(menuItem(/^Release/));
  expect(chosen()).toEqual({ id: release.id, home: false });
  await act(() =>
    useUiStateStore.getState().dispatchProjectProfile({ type: "delete", id: personal.id }),
  );
  expect(localStorage.getItem(botTeamStorageKey(personal.id))).toBeNull();
  expect(team(work.id)).toEqual([releaseRef]);
  expect(chosen()).toEqual({ id: release.id, home: false });
  expect(
    dispatchedCommands().filter(
      (command) => command.type === "message.dispatch" || command.type === "thread.create",
    ),
  ).toEqual([]);
});

it("keeps same-ID bots on their own hosts as permission, connection and directory change", async () => {
  using _environment = installFakeEnvironment([projectWork], { bots: directory(null) });
  using profiles = installProfiles();
  const { remote } = projectProfileFixtures();
  const refs = [shared, { environmentId: remote, botId: BOT_ID }];
  localStorage.setItem(botTeamStorageKey(personal.id), JSON.stringify(refs));
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  const localHome = page.getByRole("button", { name: "Open Jira Scout Home" });
  await expect.element(localHome).toBeVisible();

  const { presentationAtom } = environmentPresentations;
  const { sessionStateAtom } = environmentSession;
  const { botsSubscribe } = serverEnvironment;
  const local = appAtomRegistry.get(presentationAtom(ENVIRONMENT_ID))!;
  const session = Option.getOrThrow(
    AsyncResult.value(appAtomRegistry.get(sessionStateAtom(ENVIRONMENT_ID))),
  );
  const connected = {
    ...local,
    entry: { ...local.entry, target: { ...local.entry.target, label: "Build host" } },
  };
  const host = Atom.make(connected);
  const access = Atom.make(AsyncResult.success<AuthSessionState>(session));
  const bots = Atom.make(
    AsyncResult.success<BotDirectory>({
      bots: [{ ...scout(null), name: "Remote Scout" }],
      connectors: [],
    }),
  ).pipe(Atom.keepAlive);
  using _host = vi
    .spyOn(environmentPresentations, "presentationAtom")
    .mockImplementation((id) => (id === remote ? host : presentationAtom(id)));
  using _access = vi
    .spyOn(environmentSession, "sessionStateAtom")
    .mockImplementation((id) => (id === remote ? access : sessionStateAtom(id)));
  using _directory = vi
    .spyOn(serverEnvironment, "botsSubscribe")
    .mockImplementation((target) =>
      target.environmentId === remote ? bots : botsSubscribe(target),
    );
  await profiles.select(personal.id);
  const remoteHome = page.getByRole("button", { name: "Open Remote Scout Home" });
  await expect.element(remoteHome).toHaveAccessibleDescription("Build host");
  await act(() =>
    appAtomRegistry.set(host, {
      ...connected,
      connection: { ...connected.connection, phase: "offline" },
    }),
  );
  await expect.element(remoteHome).not.toBeInTheDocument();
  await expect.element(page.getByTestId("sidebar-bots").getByText(/Offline/)).toBeVisible();
  await act(() => appAtomRegistry.set(host, connected));
  await expect.element(remoteHome).toBeVisible();
  await act(() =>
    appAtomRegistry.set(access, AsyncResult.success({ ...session, permissions: [] })),
  );
  await expect.element(remoteHome).not.toBeInTheDocument();
  await expect.element(page.getByTestId("sidebar-bots").getByText(/permission/)).toBeVisible();
  await act(() => {
    appAtomRegistry.set(bots, AsyncResult.success({ bots: [], connectors: [] }));
    appAtomRegistry.set(access, AsyncResult.success(session));
  });
  await expect
    .element(page.getByTestId("sidebar-bots").getByText(/Bot no longer available/))
    .toBeVisible();
  await expect.element(localHome).toBeVisible();
  expect(localStorage.getItem(botTeamStorageKey(personal.id))).toBe(JSON.stringify(refs));
});
