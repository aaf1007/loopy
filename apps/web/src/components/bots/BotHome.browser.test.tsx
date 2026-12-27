import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type BotDirectory, type BotSummary } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; importing it here keeps its first transform out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  SCRATCH_PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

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
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);

  const openHome = page.getByRole("button", { name: "Open Jira Scout Home" });
  await expect.element(openHome).toBeVisible();
  // Work the bot did in a project stays under that project; Threads keeps other chats.
  await expect.element(page.getByText("Scratch note", { exact: true })).toBeVisible();
  expect(sidebarRow(projectWork.id)).not.toBeNull();
  expect(sidebarRow(scratchNote.id)).not.toBeNull();
  expect(sidebarRow(home.id)).toBeNull();

  await userEvent.click(openHome);
  await expect
    .element(page.getByRole("button", { name: "Thread actions for Jira Scout" }))
    .toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${home.id}`);
  await expect.element(openHome).toHaveAttribute("aria-current", "page");
  await expect.element(page.getByText("Home · No project").first()).toBeVisible();
  expect(sidebarRow(home.id)).toBeNull();

  await app.router.navigate({ href: `/${ENVIRONMENT_ID}/${projectWork.id}` });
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
  await userEvent.click(openHome);
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Plan my week");
  expect(app.router.state.location.pathname).toBe(`/draft/${draftId}`);
  expect(Object.keys(useComposerDraftStore.getState().draftThreadsByThreadKey)).toHaveLength(2);
});
