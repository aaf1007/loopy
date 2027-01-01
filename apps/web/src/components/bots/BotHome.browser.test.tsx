import { createMemoryHistory } from "@tanstack/react-router";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  MessageId,
  RunId,
  ProviderTurnId,
  type AssignmentChat,
  type BotSessionRequest,
  CheckpointId,
  type FollowUpCheck,
  type ResumeAssignment,
  type SideInput,
  type SideSnapshot,
  type ShareSideMessage,
  NodeId,
  ProviderInstanceId,
  ProviderDriverKind,
  type OrchestrationV2Subagent,
  BotError,
  WS_METHODS,
  type CheckoutRun,
  type FixResult,
  type RepairAction,
  type BotDocument,
  type BotWrite,
  type LearnedCheck,
  type LearnedCheckAction,
  type LearnedChecks,
  type ProjectWatch,
  type ProjectWatchAction,
  type ProjectWatchSnapshot,
  type TeamAction,
  type TeamQuestion,
  type TeamExchange,
  type TeamItem,
  type RepairItem,
  type FixTry,
  type MorningSnapshot,
  type WeekdaySnapshot,
  type MorningDecision,
  type FixAction,
  type BotBriefInput,
  type BotBriefResult,
  type BriefAccess,
  type BriefAppsInput,
  type BriefAppsResult,
  type BriefDraftInput,
  type BriefDraft,
  type BriefGoogleAccount,
  type BriefGoogleInput,
  type BotDirectory,
  type BotSummary,
  type BotCheckoutStatus,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { addGroup, emptyViews, rememberChat, useSplitViews } from "../chat/splitViews";
import { openBotPanel, openBrief } from "./botPanel";
import { layoutThreadSelection } from "../chat/threadLayout";
import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; importing it here keeps its first transform out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests, persistClientSettingsPatch } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { environmentShell } from "~/state/shell";
import { getRouter } from "~/router";
import { useUiStateStore } from "~/uiStateStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  SCRATCH_PROJECT_ID,
  CODEX_PROVIDER,
  answerRpc,
  isThreadSubscribed,
  emitThreadShell,
  finishShellSync,
  assistantItem,
  dispatchedCommands,
  emitThreadEvent,
  installFakeEnvironment,
  threadWithHistory,
  threadWithQuestion,
  runningRun,
  userItem,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { teamJob, scout as testScout, echo as testEcho } from "../../../test/teamJob";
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

const chatTools = () => page.getByRole("button", { name: "Chat tools" });
const revealHomeTools = async () => {
  const trigger = chatTools();
  await expect.element(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await expect.element(trigger).toHaveAttribute("aria-expanded", "true");
};

async function revealNarrowTools() {
  await expect.element(page.getByRole("button", { name: "Jira Scout details" })).toBeVisible();
  await page.viewport(390, 844);
  await expect.element(chatTools()).toBeVisible();
  await revealHomeTools();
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

it.each([true, false])(
  "opens Loopy without a turn when provider readiness is %s",
  async (ready) => {
    using _environment = installFakeEnvironment([], {
      bots: { bots: [], connectors: [] },
      botProjectChats: true,
      ...(!ready && { providers: [] }),
    });
    const writes: BotWrite[] = [];
    using _write = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
      writes.push(input);
      return Effect.succeed({ id: BOT_ID, revision: 1 });
    });
    await using app = await renderApp("/welcome");
    await expect.element(page.getByRole("heading", { name: "Meet Loopy" })).toBeVisible();
    if (ready) {
      await page.getByRole("button", { name: /Using .*Change/ }).click();
      await expect
        .element(page.getByRole("heading", { name: "Choose a model provider" }))
        .toBeVisible();
      await expect.element(page.getByRole("button", { name: /^Continue with / })).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Set up later" })).toBeVisible();
      await page.getByRole("button", { name: "Back", exact: true }).click();
    }
    expect(writes).toHaveLength(0);
    await page
      .getByRole("button", { name: ready ? "Get started" : "Set up later", exact: true })
      .click();
    await vi.waitFor(() => expect(app.router.state.location.pathname).toMatch(/^\/draft\//));
    expect(writes).toEqual([
      expect.objectContaining({
        type: "create",
        starter: "loopy",
        profile: expect.objectContaining({
          kind: "bot",
          grants: [],
          soul: "Keep an eye on my day. Ask me before sharing anything with a coding agent.",
          modelSelection: ready ? expect.objectContaining({ model: expect.any(String) }) : null,
        }),
      }),
    ]);
    expect(dispatchedCommands()).toHaveLength(0);
  },
);

it("keeps an unconfigured provider in Loopy’s chooser and opens its settings on this host", async () => {
  using _environment = installFakeEnvironment([], {
    bots: { bots: [], connectors: [] },
    botProjectChats: true,
    providers: [{ ...CODEX_PROVIDER, status: "warning", auth: { status: "unauthenticated" } }],
  });
  await using app = await renderApp("/welcome");
  await page.getByRole("button", { name: "Get started" }).click();
  await expect
    .element(page.getByRole("heading", { name: "Choose a model provider" }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Codex", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByRole("button", { name: "Set up later" })).toBeVisible();
  await page.getByRole("button", { name: "Set up Codex" }).click();
  await vi.waitFor(() => expect(app.router.state.location.pathname).toBe("/settings/providers"));
  expect(app.router.state.location.search).toMatchObject({
    environmentId: ENVIRONMENT_ID,
    instanceId: "codex",
  });
  expect(dispatchedCommands()).toHaveLength(0);
});

function freshLaunch() {
  const last = localStorage.getItem("loopy:last-chat:v1");
  const views = useSplitViews.getState();
  const drafts = useComposerDraftStore.getState();
  useSplitViews.setState(emptyViews, true);
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  return {
    [Symbol.dispose]() {
      useSplitViews.setState(views, true);
      useComposerDraftStore.setState(drafts, true);
      if (last === null) localStorage.removeItem("loopy:last-chat:v1");
      else localStorage.setItem("loopy:last-chat:v1", last);
    },
  };
}

it.each([home, projectWork])(
  "returns to the last standalone chat $title on launch without sending",
  async (thread) => {
    using _restore = freshLaunch();
    using _environment = installFakeEnvironment([home, projectWork], {
      bots: { bots: [{ ...scout(home.id), kind: "coding" }], connectors: [] },
      botProjectChats: true,
    });
    const path = `/${ENVIRONMENT_ID}/${thread.id}`;
    {
      await using _app = await renderApp(path);
      const editor = page.getByTestId("composer-editor");
      await editor.click();
      await userEvent.keyboard("Unsent caption changes");
    }
    useSplitViews.setState(emptyViews, true);
    await using app = await renderApp("/");
    await vi.waitFor(() => expect(app.router.state.location.pathname).toBe(path));
    await expect
      .element(page.getByTestId("composer-editor"))
      .toHaveTextContent("Unsent caption changes");
    expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
  },
);

it("reopens the chosen unsent chat on launch even with another draft in the project", async () => {
  using _restore = freshLaunch();
  using _environment = installFakeEnvironment([projectWork], {
    bots: { bots: [{ ...scout(null), kind: "coding" }], connectors: [] },
    botProjectChats: true,
  });
  const drafts = useComposerDraftStore.getState();
  const draftId = DraftId.make("caption-export");
  const project = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  drafts.setProjectDraftThreadId(project, draftId, {
    threadId: ThreadId.make("first"),
    bot: { id: BOT_ID, home: false },
  });
  drafts.setPrompt(draftId, "Unsent note on the first chat");
  drafts.setProjectDraftThreadId(project, DraftId.make("other"), {
    threadId: ThreadId.make("second"),
  });
  rememberChat({ kind: "draft", draftId });
  await using app = await renderApp("/");
  await vi.waitFor(() => expect(app.router.state.location.pathname).toBe(`/draft/${draftId}`));
  await expect
    .element(page.getByTestId("composer-editor"))
    .toHaveTextContent("Unsent note on the first chat");
  expect(dispatchedCommands()).toHaveLength(0);
});

it("waits for chats to catch up when projects appear first on launch", async () => {
  using _restore = freshLaunch();
  const delayed = { ...projectWork, id: ThreadId.make("late-project-task") };
  using _environment = installFakeEnvironment([{ ...delayed, olderSettled: true }], {
    holdShellSync: true,
    bots: directory(null),
  });
  rememberChat({ kind: "server", threadRef: scopeThreadRef(ENVIRONMENT_ID, delayed.id) });
  await using app = await renderApp("/");
  await vi.waitFor(
    () =>
      expect(appAtomRegistry.get(environmentShell.statusAtom(ENVIRONMENT_ID))).toBe(
        "synchronizing",
      ),
    { timeout: 5_000 },
  );
  expect(app.router.state.location.pathname).toBe("/");
  await act(async () => {
    await emitThreadShell(delayed);
    await finishShellSync();
  });
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${delayed.id}`),
  );
  expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
});

it("does not resume the same thread id on another host", async () => {
  using _restore = freshLaunch();
  using _environment = installFakeEnvironment([projectWork], { bots: directory(null) });
  rememberChat({
    kind: "server",
    threadRef: scopeThreadRef(EnvironmentId.make("other-host"), projectWork.id),
  });
  await using app = await renderApp("/");
  await vi.waitFor(() => expect(app.router.state.location.pathname).toMatch(/^\/draft\//));
  expect(dispatchedCommands()).toHaveLength(0);
});

it("reopens a renamed Loopy instead of making another on setup", async () => {
  using _environment = installFakeEnvironment([home], {
    bots: { bots: [{ ...scout(home.id), starter: "loopy" }], connectors: [] },
    botProjectChats: true,
  });
  await using app = await renderApp("/welcome");
  await page.getByRole("button", { name: "Open chat", exact: true }).click();
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${home.id}`),
  );
  expect(dispatchedCommands()).toHaveLength(0);
});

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
  await expect
    .element(page.getByRole("button", { name: "Toggle terminal drawer" }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Meta>}j{/Meta}");
  expect(document.querySelector("[data-terminal-owner=drawer]")).toBeNull();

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

it("links an explicitly tested app server without granting any of its tools", async () => {
  const bot = scout(home.id);
  using _environment = installFakeEnvironment([home], {
    bots: directory(home.id),
    botProjectChats: true,
    botConnectorApps: true,
  });
  using _read = answerRpc(WS_METHODS.botsGet, () =>
    Effect.succeed({ ...bot, soul: "Plan", memoryMode: "manual" as const, notes: [], grants: [] }),
  );
  using _test = answerRpc(WS_METHODS.botsTestConnector, () =>
    Effect.succeed([
      { name: "search", description: "Find tickets", inputSchema: { type: "object" } },
    ]),
  );
  const writes: BotWrite[] = [];
  using _write = answerRpc(WS_METHODS.botsWrite, (value: BotWrite) => {
    writes.push(value);
    return Effect.succeed({ id: "5622a56f-1f9e-4be4-9bdd-3501a066f83b", revision: 1 });
  });
  await using app = await renderApp(homePath);
  await page.getByRole("button", { name: "Manage apps" }).click();
  await page.getByRole("button", { name: "Jira · Connect" }).click();
  await page.getByRole("button", { name: "Add MCP server" }).click();
  const name = page.getByRole("textbox", { name: "Server name" });
  await expect.element(name).toHaveValue("Jira");
  await expect.element(page.getByRole("combobox", { name: "App" })).toHaveTextContent("Jira");
  await name.fill("Team tracker");
  const url = "https://issues.example.invalid/mcp";
  await page.getByRole("textbox", { name: "Endpoint URL" }).fill(url);
  const save = page.getByRole("button", { name: "Save server" });
  await expect.element(save).toBeDisabled();
  await page.getByRole("button", { name: "Test connection" }).click();
  await expect.element(save).toBeEnabled();
  expect(writes).toEqual([]);
  await save.click();
  await expect.element(save).not.toBeInTheDocument();
  expect(writes).toEqual([
    {
      type: "connect",
      app: "jira",
      name: "Team tracker",
      previous: null,
      allowCommand: false,
      connection: { type: "http", url, secrets: [] },
    },
  ]);
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("reviews tools on the chosen server without inheriting another account’s access", async () => {
  const bot = { ...scout(home.id), toolCount: 1 };
  const team = { id: "5622a56f-1f9e-4be4-9bdd-3501a066f83b", revision: 3 };
  const personal = { id: "eb35fb3a-d29f-47af-ba33-ad198f2e3421", revision: 1 };
  const connectors = [
    { ...personal, name: "Personal", type: "http" as const, app: "jira" as const },
    { ...team, name: "Team", type: "http" as const, app: "jira" as const },
  ];
  using _environment = installFakeEnvironment([home], {
    bots: { bots: [bot], connectors },
    botProjectChats: true,
    botConnectorApps: true,
  });
  using _read = answerRpc(WS_METHODS.botsGet, () =>
    Effect.succeed({
      ...bot,
      soul: "Plan",
      notes: [],
      memoryMode: "manual" as const,
      grants: [{ ...team, tools: ["search"] }],
    }),
  );
  using _server = answerRpc(WS_METHODS.botsGetConnector, ({ id }: { id: string }) =>
    Effect.succeed({
      ...connectors.find((server) => server.id === id)!,
      connection: { type: "http" as const, url: "https://issues.example.invalid/mcp", secrets: [] },
      tools: [
        { name: "search", description: "Find issues", inputSchema: {} },
        { name: "update", description: "Update an issue", inputSchema: {} },
      ],
    }),
  );
  const writes: BotWrite[] = [];
  using _write = answerRpc(WS_METHODS.botsWrite, (value: BotWrite) => {
    writes.push(value);
    return Effect.succeed({ id: bot.id, revision: 2 });
  });
  await using app = await renderApp(homePath);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Manage apps").click();
  const jira = button("Jira · Review access");
  await expect.element(jira.getByText("Team", { exact: true })).toBeVisible();
  await expect.element(jira.getByText("Personal", { exact: true })).not.toBeInTheDocument();
  await jira.click();
  const search = page.getByRole("switch", { name: "search" });
  const update = page.getByRole("switch", { name: "update" });
  await expect.element(search).toBeChecked();
  await expect.element(update).not.toBeChecked();
  await search.click();
  await expect.element(button("Remove Jira for Jira Scout")).toBeEnabled();
  await update.click();
  await button("Team").click();
  await page.getByRole("menuitem", { name: "Personal" }).click();
  await expect.element(button("Personal")).toBeVisible();
  await expect.element(search).not.toBeChecked();
  await expect.element(update).not.toBeChecked();
  await expect.element(button("Save access")).toBeDisabled();
  expect(writes).toEqual([]);
  await search.click();
  await button("Save access").click();
  await expect.element(button("Jira · Review access")).toBeVisible();
  expect(writes).toEqual([
    { type: "appTools", id: bot.id, revision: 1, connector: personal, tools: ["search"] },
  ]);
  expect(app.router.state.location.pathname).toBe(homePath);
});

it.each([
  ["signed out", "This provider is not available."],
  ["using another provider", "Choose Codex or Claude Code to use this bot’s tools."],
  ["using a disabled provider", "This provider is not available."],
  ["isolated", "Connected apps are off for this task."],
])("can remove access while this chat is %s without adding tools", async (mode, warning) => {
  const bot = {
    ...scout(home.id),
    toolCount: 1,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  };
  const server = { id: "5622a56f-1f9e-4be4-9bdd-3501a066f83b", revision: 3 };
  const conn = { ...server, name: "Work", type: "http" as const, app: "github" as const };
  const cursor = { ...CODEX_PROVIDER, driver: "cursor", instanceId: "cursor" };
  const chat: FakeThread = {
    ...home,
    ...(mode.startsWith("using") && {
      modelSelection: { instanceId: ProviderInstanceId.make("cursor"), model: "auto" },
    }),
    ...(mode === "isolated" && { bot: { ...home.bot!, connectorAccess: "none" as const } }),
  };
  using _env = installFakeEnvironment([chat], {
    botProjectChats: true,
    botConnectorApps: true,
    bots: { bots: [bot], connectors: [conn] },
    settings: {
      providerInstances: {
        [ProviderInstanceId.make("cursor")]: {
          driver: ProviderDriverKind.make("cursor"),
          enabled: mode === "using another provider",
        },
      },
    },
    providers:
      mode === "signed out"
        ? [{ ...CODEX_PROVIDER, status: "warning", auth: { status: "unauthenticated" } }]
        : [CODEX_PROVIDER, cursor],
  });
  using _details = answerRpc(WS_METHODS.botsGet, () =>
    Effect.succeed({
      ...bot,
      soul: "Check issues",
      notes: [],
      memoryMode: "manual" as const,
      grants: [{ ...server, tools: ["search"] }],
    }),
  );
  using _server = answerRpc(WS_METHODS.botsGetConnector, () =>
    Effect.succeed({
      ...conn,
      connection: { type: "http" as const, url: "https://example.invalid/tools", secrets: [] },
      tools: ["search", "publish"].map((name) => ({ name, description: name, inputSchema: {} })),
    }),
  );
  const writes: BotWrite[] = [];
  using _save = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
    writes.push(input);
    return Effect.succeed({ id: bot.id, revision: 2 });
  });
  await using app = await renderApp(homePath);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Manage apps").click();
  const github = button("GitHub · Check access");
  await expect.element(github.getByText("Work", { exact: true })).toBeVisible();
  await github.click();
  const access = page.getByRole("dialog", { name: "App access" });
  await expect.element(access.getByText(warning)).toBeVisible();
  const search = access.getByRole("switch", { name: "search", exact: true });
  await expect.element(search).toBeChecked();
  await expect.element(access.getByRole("switch", { name: "publish", exact: true })).toBeDisabled();
  await search.click();
  await button("Remove GitHub for Jira Scout").click();
  await expect.element(page.getByRole("dialog", { name: "Connect apps" })).toBeVisible();
  expect(writes).toEqual([
    { type: "appTools", id: bot.id, revision: 1, connector: server, tools: [] },
  ]);
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("searches available apps by task and grants one account to this chat’s bot", async () => {
  using _environment = installFakeEnvironment([home], {
    botProjectChats: true,
    bots: directory(home.id),
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
  });
  const writes: BriefGoogleInput[] = [];
  using _read = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.make({
      sources: [],
      version: "samples",
      google: { version: "none", unavailable: false },
      unavailable: false,
    }),
  );
  using _google = answerRpc(WS_METHODS.botsBriefGoogle, (input: BriefGoogleInput) => {
    writes.push(input);
    return Effect.succeed([
      {
        kind: "mail" as const,
        found: { key: "mail-me", account: "me@example.invalid" },
        issue: null,
      },
    ]);
  });
  await using app = await renderApp(homePath);
  await expect
    .element(page.getByTestId("sidebar-bots").getByText("Jira Scout", { exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "Apps for Jira Scout" }).click();
  const catalog = page.getByRole("dialog", { name: "Connect apps" });
  await expect.element(catalog.getByText("Jira Scout", { exact: true })).toBeVisible();
  const field = catalog.getByRole("searchbox");
  await field.fill("unknown");
  await expect.element(catalog.getByText("No matching apps")).toBeVisible();
  await field.fill("draft");
  await expect.element(catalog.getByRole("button", { name: /Figma/ })).not.toBeInTheDocument();
  await catalog.getByRole("button", { name: /Gmail/ }).click();
  const access = page.getByRole("dialog", { name: "App access" });
  await expect.element(access.getByText("Permissions for Jira Scout")).toBeVisible();
  expect(writes).toEqual([]);
  await access.getByRole("button", { name: "Check Google access" }).click();
  await expect.element(access.getByText("me@example.invalid")).toBeVisible();
  expect(writes).toEqual([{ action: "check", kind: "mail" }]);
  await access.getByRole("button", { name: "Allow for Jira Scout" }).click();
  await expect.element(field).toHaveValue("draft");
  expect(writes.at(-1)).toEqual({
    action: "connect",
    keys: ["mail-me"],
    grant: { id: BOT_ID, revision: 1, version: "none" },
  });
  await catalog.getByRole("button", { name: /Gmail/ }).click();
  await expect.element(access).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(field).toHaveValue("draft");
  await userEvent.keyboard("{Escape}");
  await expect.element(catalog).not.toBeInTheDocument();
  await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("keeps the current chat and draft visible while changing groups in messenger settings", async () => {
  const lead = scout(home.id);
  const bolt = {
    ...scout(null),
    id: "5eaa16c9-aa62-4918-8352-248e53024fe7",
    kind: "coding" as const,
    name: "Bolt",
  };
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: { bots: [lead, bolt], connectors: [] },
    botProjectChats: true,
  });
  const drafts = useComposerDraftStore.getState();
  using _restore = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
  const ref = scopeThreadRef(ENVIRONMENT_ID, home.id);
  drafts.setPrompt(ref, "Keep this draft");
  await using app = await renderApp(homePath);
  const sidebar = page.getByTestId("sidebar-bots");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const grouping = dialog.getByRole("switch", { name: "Separate bots and coding agents" });
  const filter = dialog.getByRole("combobox", { name: "Show in sidebar" });
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Keep this draft");
  await expect.element(sidebar.getByText("Jira Scout", { exact: true })).toBeVisible();
  const preview = sidebar.getByText("Draft · Keep this draft", { exact: true });
  await expect.element(preview).toBeVisible();
  await settings.click();
  await expect.element(grouping).toHaveAttribute("aria-checked", "false");
  await expect.element(filter).not.toBeInTheDocument();
  await expect.element(dialog.getByRole("button", { name: "Apps for Jira Scout" })).toBeVisible();
  await grouping.click();
  await filter.click();
  await page.getByRole("option", { name: "Coding agents only" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect.element(sidebar.getByText("Bolt", { exact: true })).toBeVisible();
  await expect.element(sidebar.getByText("Jira Scout", { exact: true })).not.toBeInTheDocument();
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Keep this draft");
  await expect.element(preview).not.toBeInTheDocument();
  await settings.click();
  await expect.element(filter).toHaveTextContent("Coding agents only");
  await grouping.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(sidebar.getByText("Jira Scout", { exact: true })).toBeVisible();
  expect(app.router.state.location.pathname).toBe(homePath);
  expect(drafts.getComposerDraft(ref)?.prompt).toBe("Keep this draft");
  await expect.element(preview).toBeVisible();
  await act(() => drafts.setPrompt(ref, ""));
  await expect.element(preview).not.toBeInTheDocument();
});

it.each(["agents", "bots"] as const)(
  "offers creation when the %s list is empty",
  async (botSidebar) => {
    const agents = botSidebar === "agents";
    const thread = agents ? home : projectWork;
    const existing = agents
      ? scout(home.id)
      : { ...scout(null), kind: "coding" as const, name: "Bolt" };
    using _environment = installFakeEnvironment([thread], {
      bots: { bots: [existing], connectors: [] },
      botProjectChats: true,
    });
    const path = `/${ENVIRONMENT_ID}/${thread.id}`;
    await using app = await renderApp(path, { botSidebar });
    const row = page
      .getByTestId("sidebar-bots")
      .getByRole("button", { name: agents ? "Add a coding agent" : "Add a bot" });
    await row.click();
    await expect
      .element(
        page.getByRole("dialog", { name: agents ? "Create coding agent" : "Create", exact: true }),
      )
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(row).toBeVisible();
    expect(app.router.state.location.pathname).toBe(path);
  },
);

it("changes bot grouping in Appearance and keeps a hidden chat open", async () => {
  const bolt = {
    ...scout(null),
    id: "5eaa16c9-aa62-4918-8352-248e53024fe7",
    kind: "coding" as const,
    name: "Bolt",
  };
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: { bots: [scout(home.id), bolt], connectors: [] },
    botProjectChats: true,
  });
  await using _app = await renderApp(homePath, { boringSidebarEnabled: false });
  const sidebar = page.getByTestId("sidebar-bots");
  await expect.element(sidebar.getByText("Bolt", { exact: true })).toBeVisible();
  await expect
    .element(sidebar.getByRole("button", { name: "Toggle main sidebar" }))
    .toHaveTextContent("Loopy");
  expect(document.querySelector("[data-thread-window-bar]")).toBeNull();
  await expect.element(page.getByRole("button", { name: "Bot details" })).toBeVisible();
  expect(document.querySelector("[data-messenger-header]")).not.toBeNull();
  await expect.element(page.getByText("Answer 0 for bot-home.")).toBeVisible();
  expect(document.querySelector("[data-chat-stamp] time")).not.toBeNull();
  expect(document.querySelector("[data-chat-reply]")).not.toBeNull();
  await expect
    .element(sidebar.getByRole("heading", { name: "Coding agents" }))
    .not.toBeInTheDocument();
  for (const botSidebar of ["grouped", "agents", "bots", "combined"] as const) {
    await act(() =>
      persistClientSettingsPatch({ botSidebar }, async (settings) => {
        expect(settings.boringSidebarEnabled).toBe(false);
      }),
    );
    await expect.element(page.getByText("Answer 0 for bot-home.")).toBeVisible();
    expect(sidebar.getByText("Jira Scout", { exact: true }).elements()).toHaveLength(
      botSidebar === "agents" ? 0 : 1,
    );
    expect(sidebar.getByText("Bolt", { exact: true }).elements()).toHaveLength(
      botSidebar === "bots" ? 0 : 1,
    );
    expect(sidebar.getByRole("heading", { name: "Coding agents" }).elements()).toHaveLength(
      botSidebar === "grouped" || botSidebar === "agents" ? 1 : 0,
    );
  }
});

it.each([
  { workRevision: 1, expected: false },
  { workRevision: 2, expected: true },
])(
  "ties the composer update notice to changed instructions or authority (work revision $workRevision)",
  async ({ workRevision, expected }) => {
    const lead = {
      ...scout(null),
      kind: "coding" as const,
      name: "Bolt",
      revision: 2,
      workRevision,
      autoDelegate: false,
    };
    using _environment = installFakeEnvironment([projectWork], {
      bots: { bots: [lead], connectors: [] },
      botProjectChats: true,
    });
    const read = vi.fn(() =>
      Effect.succeed({
        id: lead.id,
        runId: RunId.make("previous-turn"),
        revision: 1,
        versions: [],
      }),
    );
    using _turn = answerRpc(WS_METHODS.botsLastTurn, read);
    await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
    await expect
      .element(page.getByRole("button", { name: "Toggle terminal drawer" }))
      .toBeVisible();
    const notice = page.getByText("Updated for the next turn");
    if (expected) await expect.element(notice).toBeVisible();
    else {
      expect(read).not.toHaveBeenCalled();
      await expect.element(notice).not.toBeInTheDocument();
    }
  },
);

it("previews the same edited handoff from either menu without sending the draft", async () => {
  const sessionChat = { ...threadWithHistory("reviewed-handoff", 1), bot: projectWork.bot! };
  using _environment = installFakeEnvironment([sessionChat], {
    bots: { bots: [{ ...scout(null), kind: "coding" }], connectors: [] },
    botProjectChats: true,
    botSessions: true,
  });
  const requests: BotSessionRequest[] = [];
  const longGoal = "a".repeat(919);
  using _fresh = answerRpc(WS_METHODS.botsSession, (input: BotSessionRequest) => {
    requests.push(input);
    if (input.text && requests.length === 3)
      return Effect.fail(new BotError({ code: "storage", message: "Try again" }));
    return Effect.succeed({
      recorded: !!input.text,
      brief: {
        sourceRunId: input.sourceRunId,
        leadId: BOT_ID,
        projectId: PROJECT_ID,
        goal: input.text ?? (requests.length === 1 ? longGoal : "Caption timing."),
        request: "Check both frames.",
        method: "manual",
        next: "wait",
        files: [],
        jobs: [],
      },
    });
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${sessionChat.id}`);
  const editor = page.getByTestId("composer-editor");
  await editor.click();
  await userEvent.keyboard("Keep this draft");
  const fresh = page.getByRole("menuitem", { name: "Continue fresh" });
  await chatTools().click();
  await fresh.click();
  const dialog = page.getByRole("dialog", { name: "Continue fresh" });
  const field = dialog.getByRole("textbox", { name: "Handoff to Jira Scout" });
  await expect.element(field).toHaveValue(`${longGoal}\nCheck both frames.`);
  await expect.element(dialog.getByRole("alert")).toBeVisible();
  await expect.element(dialog.getByRole("button", { name: "Start fresh session" })).toBeDisabled();
  await expect.element(field).toHaveFocus();
  await field.fill("Unsent");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(requests).toHaveLength(1);
  const original = {
    threadId: sessionChat.id,
    leadId: BOT_ID,
    sourceRunId: sessionChat.runs[0]!.id,
    projectId: PROJECT_ID,
  };
  expect(requests[0]).toMatchObject(original);
  expect(requests[0]?.text).toBeUndefined();
  await page.getByRole("button", { name: /Switch chats · render/ }).click();
  await fresh.click();
  await expect.element(field).toHaveValue("Caption timing.\nCheck both frames.");
  const start = dialog.getByRole("button", { name: "Start fresh session" });
  for (const invalid of ["  ", "a".repeat(921)]) {
    await field.fill(invalid);
    await expect.element(start).toBeDisabled();
  }
  await field.fill("  Use the same frame.  ");
  await start.click();
  await expect.element(dialog.getByRole("alert")).toBeVisible();
  await expect.element(field).toHaveValue("  Use the same frame.  ");
  await start.click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(requests[3]).toMatchObject({ ...original, text: "Use the same frame." });
  await expect.element(editor).toHaveTextContent("Keep this draft");
});

it("keeps the branch notice short and opens the full host explanation", async () => {
  const message =
    "Could not rename the worktree branch, so it stays loopy/389a2829. Text generation failed.";
  const notice = {
    ...assistantItem(projectWork.id, projectWork.runs[0]!.id, "branch", 3, ""),
    type: "system_notice" as const,
    title: "Branch not renamed",
    message,
  };
  using _environment = installFakeEnvironment(
    [{ ...projectWork, items: [...projectWork.items, notice] }],
    {
      bots: { bots: [{ ...scout(null), kind: "coding" }], connectors: [] },
      botProjectChats: true,
    },
  );
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  await page.viewport(390, 844);
  const warning = page.getByRole("button", { name: notice.title });
  await expect.element(warning).toHaveAttribute("aria-expanded", "false");
  const row = warning.element().closest('[data-v2-item-type="system_notice"]')!;
  const icon = row.querySelector("svg")!.getBoundingClientRect();
  const label = document.createRange();
  label.selectNodeContents(row.querySelector("p span")!.lastChild!);
  const caption = label.getBoundingClientRect();
  expect(Math.abs((icon.top + icon.bottom - caption.top - caption.bottom) / 2)).toBeLessThan(4);
  await expect.element(page.getByText(message).last()).not.toBeVisible();
  await warning.click();
  await expect.element(page.getByText(message).last()).toBeVisible();
  await warning.click();
  await expect.element(page.getByText(message).last()).not.toBeVisible();
  await page.viewport(1360, 880);
  await expect.element(warning).not.toBeInTheDocument();
  await expect.element(page.getByText(message)).toBeVisible();
});

it.each(["automatic", "manual"] as const)(
  "keeps the %s handoff readable in the original chat",
  async (method) => {
    const run = projectWork.runs[0]!;
    const checkpoint = {
      ...assistantItem(projectWork.id, run.id, "boundary", 3, ""),
      type: "system_notice" as const,
      level: "info" as const,
      message: "Fresh session",
      botHandoff: {
        sourceRunId: run.id,
        method,
        leadId: BOT_ID,
        projectId: PROJECT_ID,
        branch: "fix/hidden",
        goal: "Keep caption timing.",
        request: "Preserve audio.\nShow the same frame.",
        ...(method === "automatic" && { testReport: { runner: "pytest" as const, tests: 9 } }),
        next: "check" as const,
        files: ["src/frames.ts"],
        jobs: [
          {
            id: NodeId.make("worker"),
            name: "Patch",
            title: "Fix export",
            state: "working" as const,
            revision: "c".repeat(40),
          },
        ],
      },
    };
    using _environment = installFakeEnvironment(
      [{ ...projectWork, items: [...projectWork.items, checkpoint] }],
      {
        bots: { bots: [{ ...scout(null), kind: "coding" }], connectors: [] },
        botProjectChats: true,
      },
    );
    await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
    const divider = page.getByRole("button", {
      name: method === "automatic" ? "Fresh session · Automatic" : "Fresh session · Manual",
    });
    await expect.element(divider).toHaveAttribute("aria-expanded", "false");
    expect(divider.element().closest(".messages-timeline-scroll")).not.toHaveClass(
      "topbar-scroll-fade",
    );
    const gap = () => {
      const button = divider.element();
      const row = button.closest("[data-chat-session]")!;
      return row.getBoundingClientRect().bottom - button.getBoundingClientRect().bottom;
    };
    expect(gap()).toBeGreaterThanOrEqual(20);
    const goal = page.getByText("Keep caption timing.");
    await expect.element(goal).not.toBeInTheDocument();
    await divider.click();
    await expect.element(goal).toBeVisible();
    await expect.element(page.getByText("render · fix/hidden")).toBeVisible();
    await expect.element(page.getByText("Was working on “Fix export”")).toBeVisible();
    await expect.element(page.getByText("Preserve audio. Show the same frame.")).toBeVisible();
    const evidence = page.getByText("pytest · 9 passed");
    if (method === "automatic") await expect.element(evidence).toBeVisible();
    else await expect.element(evidence).not.toBeInTheDocument();
    await expect.element(page.getByText("src/frames.ts")).toBeVisible();
    const card = goal.element().closest(".session-brief")!;
    const row = card.closest("[data-chat-session]")!;
    expect(row.getBoundingClientRect().bottom - card.getBoundingClientRect().bottom).toBeLessThan(
      5,
    );
    await divider.click();
    await expect.element(goal).not.toBeInTheDocument();
    await expect.element(evidence).not.toBeInTheDocument();
  },
);

it("saves just the completed command for this chat’s agent and project", async () => {
  const agent = { ...scout(null), kind: "coding" as const, name: "Bolt" };
  const profile: BotDocument = {
    ...agent,
    soul: "Review code.",
    memoryMode: "manual",
    notes: [],
    grants: [],
  };
  const command = {
    ...assistantItem(projectWork.id, projectWork.runs[0]!.id, "test", 4, ""),
    type: "command_execution" as const,
    input: "node --test captions.test.mjs",
    exitCode: 0,
    reportedPassingTests: 1,
    output: "✔ private output (0.42ms)",
  };
  using _environment = installFakeEnvironment(
    [{ ...projectWork, items: [...projectWork.items, command] }],
    {
      bots: { bots: [agent], connectors: [] },
      botProjectChats: true,
    },
  );
  const writes: BotWrite[] = [];
  using _read = answerRpc(WS_METHODS.botsGet, () => Effect.succeed(profile));
  using _write = answerRpc(WS_METHODS.botsWrite, (value: BotWrite) => {
    writes.push(value);
    return Effect.succeed({ id: agent.id, revision: 2 });
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  await page.getByRole("button", { name: "Review changes", exact: true }).first().click();
  const panel = page.getByRole("complementary", { name: "render workspace" });
  await panel.getByRole("button", { name: "Tests", exact: true }).click();
  await panel.getByRole("button", { name: "Save for render" }).click();
  await vi.waitFor(() =>
    expect(writes).toEqual([
      {
        type: "memory",
        id: agent.id,
        revision: agent.revision,
        change: {
          action: "remember",
          text: command.input,
          projectId: PROJECT_ID,
          sourceThreadId: projectWork.id,
        },
      },
    ]),
  );
});

it("opens the compact project workspace from a coding chat and restores the header on Escape", async () => {
  const lead = { ...scout(null), kind: "coding" as const, name: "Bolt" };
  using _environment = installFakeEnvironment([projectWork], {
    bots: { bots: [lead], connectors: [] },
    botProjectChats: true,
  });
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  const opener = page.getByRole("button", { name: "Review changes", exact: true }).first();
  await opener.click();
  const panel = page.getByRole("complementary", { name: "render workspace" });
  await expect
    .element(panel.getByRole("heading", { name: "Review the sidebar changes" }))
    .toBeVisible();
  const changes = panel.getByRole("button", { name: "Changes", exact: true });
  await expect.element(changes).toHaveAttribute("aria-pressed", "true");
  await page.viewport(760, 500);
  await expect.element(panel).toHaveAttribute("data-overlay", "true");
  const rail = document.querySelector<HTMLElement>("[data-app-sidebar]")!;
  expect(rail.inert).toBe(true);
  expect(rail.getBoundingClientRect().width).toBeGreaterThan(190);
  expect(panel.element().getBoundingClientRect().width).toBe(488);
  await page.viewport(1050, 780);
  await expect.element(panel).not.toHaveAttribute("data-overlay");
  expect(rail.inert).toBe(false);
  await expect.element(panel.getByRole("heading", { name: "No changes yet" })).toBeVisible();
  await expect.element(panel.getByText(/when Bolt edits files/)).toBeVisible();
  await expect.element(panel.getByRole("button", { name: "Open diff" })).toBeVisible();
  await expect
    .element(panel.getByRole("button", { name: "Compare frames" }))
    .not.toBeInTheDocument();
  const tests = panel.getByRole("button", { name: "Tests", exact: true });
  await tests.click();
  await expect.element(changes).toHaveAttribute("aria-pressed", "false");
  await expect.element(tests).toHaveAttribute("aria-pressed", "true");
  await expect
    .element(panel.getByRole("heading", { name: "No completed check yet" }))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(panel).not.toBeInTheDocument();
  await expect.element(opener).toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${projectWork.id}`);
});

it.each(["enabled", "disabled", "absent"])(
  "starts a coding project outside personal chat when Bolt is %s",
  async (state) => {
    const enabled = state === "enabled";
    const agent = {
      ...scout(null),
      id: "5eaa16c9-aa62-4918-8352-248e53024fe7",
      name: "Bolt",
      kind: "coding" as const,
      enabled,
    };
    using _environment = installFakeEnvironment([home, projectWork], {
      bots: {
        bots: state === "absent" ? [scout(home.id)] : [scout(home.id), agent],
        connectors: [],
      },
      botProjectChats: true,
    });
    await using app = await renderApp(homePath);
    await chatTools().click();
    await page.getByRole("menuitem", { name: "Start a coding project" }).click();
    const dialog = page.getByRole("dialog");
    if (enabled) {
      await expect.element(dialog.getByText("Bolt", { exact: true })).toBeVisible();
      await expect.element(dialog.getByRole("heading", { name: "New chat" })).toBeVisible();
    } else {
      await expect
        .element(dialog.getByRole("heading", { name: "Create coding agent" }))
        .toBeVisible();
      await expect
        .element(dialog.getByRole("group", { name: "New bot or agent" }))
        .not.toBeInTheDocument();
      await expect
        .element(dialog.getByRole("textbox", { name: "Name" }))
        .toHaveValue(state === "absent" ? "Bolt" : "");
    }
    await userEvent.keyboard("{Escape}");
    expect(app.router.state.location.pathname).toBe(homePath);
    expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
  },
);

it.each([true, false])(
  "reviews only the chosen task with an available coding agent (%s)",
  async (enabled) => {
    const drafts = useComposerDraftStore.getState();
    using _drafts = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
    const lead = { ...scout(home.id), kind: "bot" as const };
    const modelSelection = {
      instanceId: ProviderInstanceId.make("codex"),
      model: enabled ? "gpt-5.4" : "removed",
    };
    const agent = {
      ...scout(null),
      name: "Bolt",
      id: "5eaa16c9-aa62-4918-8352-248e53024fe7",
      kind: "coding" as const,
      revision: 9,
      toolCount: 3,
      modelSelection,
    };
    using _environment = installFakeEnvironment([home, projectWork], {
      bots: { bots: [lead, agent], connectors: [] },
      botProjectChats: true,
      projectRepairs: true,
    });
    using _feed = answerRpc(WS_METHODS.repairFeed, () => Stream.make([]));
    const actions: RepairAction[] = [];
    using _submit = answerRpc(WS_METHODS.repairAction, (input: RepairAction) => {
      actions.push(input);
      return Effect.succeed({ id: "0b2a4104-14e9-481a-8fb3-18b7de070a01" });
    });
    await using app = await renderApp(homePath);
    const editor = page.getByTestId("composer-editor");
    await editor.click();
    await userEvent.keyboard("Keep the entire email here");
    const open = async () => {
      await chatTools().click();
      await page.getByRole("menuitem", { name: "Ask a coding agent" }).click();
    };
    await open();
    const dialog = page.getByRole("dialog", { name: "Ask a coding agent" });
    const field = dialog.getByRole("textbox", { name: "Task", exact: true });
    const review = dialog.getByRole("button", { name: "Review request" });
    await expect.element(field).toHaveValue("");
    await expect.element(review).toBeDisabled();
    await expect
      .element(dialog.getByRole("combobox", { name: "Coding agent" }))
      .toHaveTextContent("Bolt");
    await expect
      .element(dialog.getByRole("combobox", { name: "Target project" }))
      .toHaveTextContent("render");
    await field.fill("Cancel this");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await open();
    await expect.element(field).toHaveValue("");
    const task = "Explain why an expired invite opens a blank screen.";
    await field.fill(task);
    expect(actions).toEqual([]);
    if (enabled) {
      await review.click();
      await expect.element(dialog).not.toBeInTheDocument();
      expect(actions).toEqual([
        {
          action: "propose",
          request: {
            task,
            projectId: PROJECT_ID,
            modelSelection,
            origin: { kind: "home", id: lead.id, revision: 1 },
            worker: { id: agent.id, revision: 9 },
            screenshot: null,
            check: null,
          },
        },
      ]);
    } else {
      await expect.element(review).toBeDisabled();
      await expect.element(dialog.getByText(/Choose a signed-in Codex/)).toBeVisible();
      await userEvent.keyboard("{Escape}");
      expect(actions).toEqual([]);
    }
    await expect.element(editor).toHaveTextContent("Keep the entire email here");
    expect(app.router.state.location.pathname).toBe(homePath);
  },
);

it("keeps personal chat tools with the bot while preserving the draft", async () => {
  const drafts = useComposerDraftStore.getState();
  using _drafts = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
  const lead = { ...scout(home.id), kind: "bot" as const };
  using _environment = installFakeEnvironment([home], {
    bots: { bots: [lead], connectors: [] },
    botProjectChats: true,
    botBrief: true,
  });
  using _read = answerRpc(WS_METHODS.botsGet, () =>
    Effect.succeed({
      ...lead,
      soul: "Personal plans",
      memoryMode: "manual" as const,
      notes: [],
      grants: [],
    }),
  );
  await using app = await renderApp(homePath);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  const outline = () =>
    getComputedStyle(editor.element().closest("[data-slot=composer-shell]")!).getPropertyValue(
      "--chat-composer-outline",
    );
  await act(() => (editor.element() as HTMLElement).focus());
  const rest = outline();
  await editor.click();
  await vi.waitFor(() => expect(outline()).not.toBe(rest));
  await userEvent.keyboard("Keep this private");
  const preview = page.getByTestId("sidebar-bots").getByText("Draft · Keep this private");
  await expect.element(preview).not.toBeInTheDocument();
  expect(editor.element().closest("[data-home-composer]")).not.toBeNull();
  await expect.element(page.getByRole("button", { name: "Brief me" })).not.toBeInTheDocument();
  await chatTools().click();
  const routine = page.getByRole("menuitem", { name: "Routine" });
  await vi.waitFor(() => expect(outline()).toBe(rest));
  await expect.element(preview).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Brief me" })).not.toBeInTheDocument();
  await userEvent.keyboard("{End}{ArrowUp}");
  await expect.element(routine).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByRole("menuitem", { name: "Brief me" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitem", { name: "Brief me" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("menuitem", { name: "Terminal" })).not.toBeInTheDocument();
  await routine.click();
  await expect.element(page.getByRole("menuitem", { name: "Brief me" })).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(page.getByRole("menuitem", { name: "Brief me" })).not.toBeInTheDocument();
  await page.getByRole("menuitem", { name: "Connect apps" }).click();
  const catalog = page.getByRole("dialog", { name: "Connect apps" });
  await expect.element(catalog.getByText("Jira Scout")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(catalog).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Manage apps" }).click();
  await expect.element(catalog).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(catalog).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Jira Scout details" }).click();
  const panel = page.getByRole("complementary", { name: "Jira Scout details" });
  await panel.getByRole("button", { name: "Apps", exact: true }).click();
  await expect.element(panel.getByText("No apps connected")).toBeVisible();
  const connect = panel.getByRole("button", { name: "Connect apps" });
  const opener = connect.element();
  await connect.click();
  await expect.element(catalog).toBeVisible();
  // The dialog has mounted but the Mac can still deliver Escape to its opener.
  await act(() =>
    opener.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    ),
  );
  await expect.element(catalog).not.toBeInTheDocument();
  await expect
    .element(panel.getByText("Choose an account and what this bot can do."))
    .toBeVisible();
  await panel.getByRole("button", { name: "Details", exact: true }).click();
  await expect.element(panel.getByRole("button", { name: "Morning brief Off" })).toBeVisible();
  await expect.element(panel.getByText("Personal plans")).toBeVisible();
  await panel.getByRole("button", { name: /Provider/ }).click();
  await page.getByRole("menuitem", { name: "More composer controls" }).click();
  await vi.waitFor(() => expect(editor.element().closest("[data-home-composer]")).toBeNull());
  await chatTools().click();
  await page.getByRole("menuitemcheckbox", { name: "More composer controls" }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(editor).toHaveTextContent("Keep this private");
  expect(app.router.state.location.pathname).toBe(homePath);
});

it.each(["project", "personal", "all chats"])(
  "saves a %s note with the chosen bot, scope and source",
  async (scope) => {
    const personal = scope === "personal";
    const thread = personal ? home : projectWork;
    const lead = {
      ...scout(personal ? home.id : null),
      kind: personal ? ("bot" as const) : ("coding" as const),
    };
    using _environment = installFakeEnvironment([thread], {
      bots: { bots: [lead], connectors: [] },
      botProjectChats: true,
    });
    const writes: BotWrite[] = [];
    const noteVersion = "fe0111ac-83fb-4fdf-aaf5-3754d9efdf2a";
    const updated = Promise.withResolvers<BotDirectory>();
    const removed = Promise.withResolvers<BotDirectory>();
    const restored = Promise.withResolvers<BotDirectory>();
    using _directory = answerRpc(WS_METHODS.botsSubscribe, () =>
      Stream.succeed({ bots: [lead], connectors: [] } satisfies BotDirectory).pipe(
        Stream.concat(Stream.fromEffect(Effect.promise(() => updated.promise))),
        Stream.concat(Stream.fromEffect(Effect.promise(() => removed.promise))),
        Stream.concat(Stream.fromEffect(Effect.promise(() => restored.promise))),
        Stream.concat(Stream.never),
      ),
    );
    using _read = answerRpc(WS_METHODS.botsGet, () =>
      Effect.succeed({
        ...lead,
        revision: lead.revision + writes.length,
        soul: "Keep scope",
        memoryMode: "manual" as const,
        notes: writes.length
          ? [
              {
                id: noteVersion,
                version: noteVersion,
                projectId: scope === "project" ? PROJECT_ID : null,
                status: writes.length === 2 ? ("archived" as const) : ("active" as const),
                sourceThreadId: thread.id,
                text: "Check captions first.",
                updatedAt: "2026-12-30T11:00:00Z",
              },
            ]
          : [],
        grants: [],
      }),
    );
    using _turn = answerRpc(WS_METHODS.botsLastTurn, () => Effect.succeed(null));
    using _write = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
      writes.push(input);
      return Effect.succeed({ id: lead.id, revision: lead.revision + writes.length, noteVersion });
    });
    await using _app = await renderApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    await chatTools().click();
    await page.getByRole("menuitem", { name: "Memory" }).click();
    await page.getByRole("button", { name: "Add memory" }).click();
    const form = page.getByRole("dialog", { name: "Add memory" });
    const target = form.getByRole("combobox", { name: "Use in" });
    if (personal) await expect.element(target).not.toBeInTheDocument();
    if (scope === "all chats") {
      await target.click();
      await page.getByRole("option", { name: "All chats with this bot" }).click();
    }
    await form.getByRole("textbox").fill("  Check captions first.  ");
    await form.getByRole("button", { name: "Save memory" }).click();
    await expect.element(form).not.toBeInTheDocument();
    await act(() =>
      updated.resolve({ bots: [{ ...lead, revision: lead.revision + 1 }], connectors: [] }),
    );
    await vi.waitFor(() => {
      const message = document.querySelector('[data-messenger="chat-notice"]')?.textContent;
      expect(message).toMatch(/^Saved for .+/);
      if (scope !== "project") expect(message).toBe("Saved for Jira Scout");
    });
    expect(writes).toEqual([
      {
        type: "memory",
        id: lead.id,
        revision: lead.revision,
        change: {
          action: "remember",
          text: "Check captions first.",
          projectId: scope === "project" ? PROJECT_ID : null,
          sourceThreadId: thread.id,
        },
      },
    ]);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await vi.waitFor(() =>
      expect(writes[1]).toMatchObject({
        revision: 2,
        change: { action: "forget", version: noteVersion },
      }),
    );
    await act(() => removed.resolve({ bots: [{ ...lead, revision: 3 }], connectors: [] }));
    const undo = page.getByRole("button", { name: "Undo removal", exact: true });
    await expect.element(undo).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
    if (personal)
      await expect
        .element(page.getByRole("button", { name: "Saved notes" }))
        .not.toBeInTheDocument();
    await undo.click();
    await vi.waitFor(() =>
      expect(writes[2]).toMatchObject({
        revision: 3,
        change: { action: "restore", version: noteVersion },
      }),
    );
    await act(() => restored.resolve({ bots: [{ ...lead, revision: 4 }], connectors: [] }));
    await expect.element(undo).not.toBeInTheDocument();
    const inline = page.getByRole("button", { name: "Undo", exact: true });
    await expect.element(inline).toBeVisible();
    const followUp = runningRun(thread.id, "fresh-question", 2, "another-question");
    await act(() => emitThreadEvent(thread.id, { type: "run.created", payload: followUp }));
    await expect.element(inline).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Remove note" })).toBeVisible();
  },
);

it.each([false, true])(
  "gates local search behind per-profile consent (enabled %s)",
  async (enabled) => {
    const lead = { ...scout(home.id), kind: "bot" as const };
    using _host = installFakeEnvironment([home], {
      bots: { bots: [lead], connectors: [] },
      botProjectChats: true,
      botMemorySearch: true,
    });
    using _read = answerRpc(WS_METHODS.botsGet, () =>
      Effect.succeed({
        ...lead,
        localSearch: enabled,
        memoryMode: "manual" as const,
        notes: [
          {
            id: lead.id,
            version: lead.id,
            status: "active" as const,
            projectId: null,
            sourceThreadId: null,
            updatedAt: "2026-12-30T11:00:00Z",
            text: "Give a short summary.",
          },
        ],
        soul: "Private notes",
        grants: [],
      }),
    );
    using _turn = answerRpc(WS_METHODS.botsLastTurn, () =>
      Effect.succeed({
        id: lead.id,
        revision: lead.revision,
        runId: RunId.make("last"),
        versions: [lead.id],
        matches: enabled ? [{ version: lead.id, reason: "alias" as const }] : [],
        search: "offline" as const,
      }),
    );
    const writes: BotWrite[] = [];
    using _write = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
      writes.push(input);
      return Effect.succeed({ id: lead.id, revision: lead.revision + 1 });
    });
    await using _app = await renderApp(homePath);
    await act(() =>
      openBotPanel({
        environmentId: ENVIRONMENT_ID,
        botId: lead.id,
        tab: "memory",
        threadId: home.id,
      }),
    );
    const dialog = page.getByRole("dialog", { name: "Memory · " + lead.name });
    if (!enabled) await dialog.getByText("Memory settings").click();
    const toggle = dialog.getByRole("switch", { name: "Local memory search" });
    await expect.element(toggle).toBeVisible();
    await expect.element(dialog.getByText(/first download is 30 MB/)).toBeVisible();
    await expect
      .element(
        dialog.getByText(enabled ? "Included last turn · Matched an alias" : "Included last turn", {
          exact: true,
        }),
      )
      .toBeVisible();
    expect(writes).toEqual([]);
    if (enabled) {
      await expect.element(toggle).toBeChecked();
      await expect.element(dialog.getByText(/last turn used text search/)).toBeVisible();
    }
    await toggle.click();
    await vi.waitFor(() =>
      expect(writes).toEqual([
        { type: "memorySearch", id: lead.id, revision: lead.revision, enabled: !enabled },
      ]),
    );
    await act(() => openBotPanel(null));
  },
);

it.each([true, false])(
  "requires confirmation before deleting an archived version (host support %s)",
  async (supported) => {
    const lead = { ...scout(home.id), kind: "bot" as const };
    using _env = installFakeEnvironment([home], {
      bots: { bots: [lead], connectors: [] },
      botProjectChats: true,
      botMemoryDelete: supported,
    });
    const note = {
      id: "c3520027-daeb-46b7-a66c-e04dfe8ee432",
      version: "938df8c4-179f-4623-bc0d-2016170e9eb5",
      text: "The previous prefix was APP.",
      status: "archived" as const,
      projectId: null,
      sourceThreadId: null,
      updatedAt: "2026-12-31T00:00:00Z",
    };
    using _read = answerRpc(WS_METHODS.botsGet, () =>
      Effect.succeed({
        ...lead,
        soul: "Review releases.",
        grants: [],
        notes: [note],
        memoryMode: "ask" as const,
      }),
    );
    using _turn = answerRpc(WS_METHODS.botsLastTurn, () => Effect.succeed(null));
    const writes: BotWrite[] = [];
    using _write = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
      writes.push(input);
      return Effect.succeed({ id: lead.id, revision: lead.revision + 1 });
    });
    await using _app = await renderApp(homePath);
    await act(() =>
      openBotPanel({
        environmentId: ENVIRONMENT_ID,
        botId: lead.id,
        threadId: home.id,
        tab: "memory",
      }),
    );
    const panel = page.getByRole("dialog", { name: "Memory · " + lead.name });
    await panel.getByText("Forgotten notes and earlier versions (1)").click();
    const remove = panel.getByRole("button", { name: "Delete", exact: true });
    await expect.element(panel.getByRole("button", { name: "Restore" })).toBeVisible();
    if (supported) {
      await remove.click();
      const dialog = page.getByRole("alertdialog");
      await expect.element(dialog.getByText(note.text)).toBeVisible();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect.element(dialog).not.toBeInTheDocument();
      expect(writes).toHaveLength(0);
      await remove.click();
      await dialog.getByRole("button", { name: "Delete permanently" }).click();
      await vi.waitFor(() =>
        expect(writes).toEqual([
          {
            type: "memory",
            id: lead.id,
            revision: lead.revision,
            change: { action: "delete", version: note.version },
          },
        ]),
      );
    } else {
      await expect.element(remove).not.toBeInTheDocument();
      expect(writes).toHaveLength(0);
    }
    await act(() => openBotPanel(null));
  },
);

it.each(["Replace saved note", "Keep both", "Dismiss", "legacy host"])(
  "reviews a conflicting request without changing it first (%s)",
  async (action) => {
    const lead = { ...scout(home.id), kind: "bot" as const, pending: 1 };
    using _env = installFakeEnvironment([home], {
      bots: { bots: [lead], connectors: [] },
      botProjectChats: true,
      botMemoryReplace: action !== "legacy host",
    });
    const saved = {
      id: "c3520027-daeb-46b7-a66c-e04dfe8ee432",
      version: "938df8c4-179f-4623-bc0d-2016170e9eb5",
      text: "The ticket prefix is APP.",
      status: "active" as const,
      projectId: null,
      sourceThreadId: null,
      updatedAt: "2026-12-31T00:00:00Z",
    };
    const request = {
      ...saved,
      id: "4eeb06b0-d3c8-4f0f-8b9f-1fdf0b6fe241",
      version: "76cb1a20-4c91-41be-8248-149838501fc4",
      text: "Ticket prefix: CUE",
      status: "suggested" as const,
      sourceThreadId: home.id,
      sourceMessageId: MessageId.make("my-request"),
    };
    using _read = answerRpc(WS_METHODS.botsGet, () =>
      Effect.succeed({
        ...lead,
        soul: "Review launches.",
        grants: [],
        notes: [request, saved],
        memoryMode: "ask" as const,
      }),
    );
    using _turn = answerRpc(WS_METHODS.botsLastTurn, () => Effect.succeed(null));
    const writes: BotWrite[] = [];
    using _write = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
      writes.push(input);
      return Effect.succeed({ id: lead.id, revision: 2 });
    });
    await using _app = await renderApp(homePath);
    await act(() =>
      openBotPanel({
        environmentId: ENVIRONMENT_ID,
        botId: lead.id,
        threadId: home.id,
        tab: "memory",
      }),
    );
    const panel = page.getByRole("dialog", { name: "Memory · " + lead.name });
    await expect.element(panel.getByText("From your message")).toBeVisible();
    await expect.element(panel.getByText(request.text)).toBeVisible();
    const replace = panel.getByRole("button", { name: "Replace saved note" });
    expect(writes).toHaveLength(0);
    if (action === "legacy host") {
      await expect.element(replace).not.toBeInTheDocument();
    } else {
      await expect.element(panel.getByText("Compare with this saved note")).toBeVisible();
      await panel.getByRole("button", { name: action, exact: true }).click();
      await vi.waitFor(() =>
        expect(writes).toEqual([
          {
            type: "memory",
            id: lead.id,
            revision: lead.revision,
            change:
              action === "Dismiss"
                ? { action: "dismiss", version: request.version }
                : {
                    action: "remember",
                    version: request.version,
                    projectId: null,
                    text: request.text,
                    sourceThreadId: home.id,
                    ...(action === "Replace saved note" && { replaceVersion: saved.version }),
                  },
          },
        ]),
      );
    }
    await act(() => openBotPanel(null));
  },
);

it("saves a standing rule inside the selected scope and keeps long notes editable", async () => {
  const lead = { ...scout(home.id), kind: "bot" as const };
  using _env = installFakeEnvironment([home], {
    bots: { bots: [lead], connectors: [] },
    botProjectChats: true,
    botMemorySearch: true,
  });
  using _read = answerRpc(WS_METHODS.botsGet, () =>
    Effect.succeed({
      ...lead,
      soul: "Review launch tasks.",
      grants: [],
      notes: [],
      memoryMode: "manual" as const,
    }),
  );
  using _turn = answerRpc(WS_METHODS.botsLastTurn, () => Effect.succeed(null));
  const writes: BotWrite[] = [];
  using _write = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
    writes.push(input);
    return Effect.succeed({ id: lead.id, revision: lead.revision + 1 });
  });
  await using _app = await renderApp(homePath);
  await act(() =>
    openBotPanel({
      environmentId: ENVIRONMENT_ID,
      botId: lead.id,
      threadId: home.id,
      tab: "memory",
    }),
  );
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add note" }).click();
  await expect.element(page.getByRole("dialog", { name: "Add memory" })).toBeVisible();
  const editor = dialog.getByRole("textbox", { name: "What should Jira Scout remember?" });
  const rule = dialog.getByRole("switch", { name: "Always include this note" });
  const save = dialog.getByRole("button", { name: "Save memory", exact: true });
  await expect.element(dialog.getByRole("button", { name: "Done" })).not.toBeInTheDocument();
  await expect
    .element(dialog.getByRole("switch", { name: "Local memory search" }))
    .not.toBeInTheDocument();
  const toggleLabel = rule.element().firstElementChild!;
  expect(toggleLabel.getBoundingClientRect().left).toBeCloseTo(
    editor.element().getBoundingClientRect().left,
  );
  await dialog.getByText("Aliases and expiration").click();
  const aliases = dialog.getByRole("textbox", { name: "Search aliases" });
  await editor.fill("Always use short sentences.");
  const expiry = dialog.getByLabelText("Expires at (local time, optional)");
  await expiry.fill("2020-02-05T11:59");
  await expect.element(save).toBeDisabled();
  await expiry.fill("2099-02-05T11:59");
  await expect.element(save).toBeEnabled();
  await aliases.fill("a".repeat(65));
  await expect.element(save).toBeDisabled();
  await aliases.fill("a\nb\nc\nd\ne\nf\ng");
  await expect.element(save).toBeDisabled();
  await aliases.fill("  prose \nwriting voice\n\nprose\n");
  await expect.element(save).toBeEnabled();
  await rule.click();
  await editor.fill("a".repeat(601));
  await expect.element(save).toBeDisabled();
  await expect.element(rule).toBeEnabled();
  await editor.fill("Always use short sentences.");
  await save.click();
  await vi.waitFor(() =>
    expect(writes).toEqual([
      {
        type: "memory",
        id: lead.id,
        revision: lead.revision,
        change: {
          action: "remember",
          text: "Always use short sentences.",
          aliases: ["prose", "writing voice"],
          expiresAt: new Date("2099-02-05T11:59").toISOString(),
          use: "always",
          projectId: null,
          sourceThreadId: home.id,
        },
      },
    ]),
  );
  await expect.element(dialog.getByRole("button", { name: "Done" })).toBeVisible();
  await dialog.getByRole("button", { name: "Add note" }).click();
  await editor.fill("This line will not be saved.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog.getByRole("button", { name: "Add note" })).toBeVisible();
  expect(writes).toHaveLength(1);
  await act(() => openBotPanel(null));
});

it("opens the agent profile beside its project and flags stale connector grants", async () => {
  const lead = { ...scout(null), kind: "coding" as const, name: "Bolt" };
  const id = "eb35fb3a-d29f-47af-ba33-ad198f2e3421";
  const profile: BotDocument = {
    ...lead,
    soul: "Keep exports in sync.",
    memoryMode: "manual",
    notes: [],
    grants: [{ id, revision: 1, tools: ["read_calendar"] }],
  };
  using _environment = installFakeEnvironment([projectWork], {
    bots: { bots: [lead], connectors: [{ id, revision: 2, name: "Calendar", type: "http" }] },
    botProjectChats: true,
    botDelegationPolicy: true,
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
  });
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.make({
      version: "samples",
      unavailable: false,
      google: { version: "one", unavailable: false },
      sources: [
        {
          key: "one",
          revision: 1,
          kind: "mail" as const,
          account: "grant@example.invalid",
          label: "Gmail",
          sample: false,
          botIds: [lead.id],
        },
        {
          key: "two",
          revision: 1,
          kind: "calendar" as const,
          account: "other@example.invalid",
          label: "Another calendar",
          sample: false,
          botIds: [],
        },
      ],
    }),
  );
  using _read = answerRpc(WS_METHODS.botsGet, () => Effect.succeed(profile));
  using _turn = answerRpc(WS_METHODS.botsLastTurn, () => Effect.succeed(null));
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  await page.getByRole("button", { name: "Bolt details" }).click();
  const panel = page.getByRole("complementary", { name: "Bolt details" });
  await expect.element(panel.getByText(profile.soul)).toBeVisible();
  await expect.element(panel.getByRole("switch", { name: "Automatic delegation" })).toBeChecked();
  await expect
    .element(panel.getByRole("button", { name: /Review the sidebar changes/ }))
    .toHaveAttribute("aria-current", "page");
  await panel.getByRole("button", { name: "Apps", exact: true }).click();
  await expect
    .element(panel.getByRole("paragraph").filter({ hasText: "Review connector access" }))
    .toBeVisible();
  await expect.element(panel.getByText("grant@example.invalid · Read only")).toBeVisible();
  await expect.element(panel.getByText(/other@example/)).not.toBeInTheDocument();
  const calls: BriefGoogleInput[] = [];
  using _google = answerRpc(WS_METHODS.botsBriefGoogle, (input: BriefGoogleInput) => {
    calls.push(input);
    return Effect.succeed([]);
  });
  await panel.getByRole("button", { name: /Gmail grant@example/ }).click();
  const access = page.getByRole("dialog", { name: "App access" });
  await expect.element(access.getByText("Permissions for Bolt")).toBeVisible();
  await expect.element(access.getByRole("switch", { name: "Send email" })).toBeDisabled();
  expect(calls).toEqual([]);
  await access.getByRole("button", { name: "Remove access for Bolt" }).click();
  await expect.element(access).not.toBeInTheDocument();
  expect(calls).toEqual([
    {
      action: "revoke",
      key: "one",
      grant: { id: lead.id, revision: lead.revision, version: "one" },
    },
  ]);
  await expect.element(panel.getByText("read_calendar")).not.toBeInTheDocument();
  await expect.element(panel.getByText("No apps connected")).not.toBeInTheDocument();
  await expect
    .element(panel.getByRole("button", { name: "Review connector access" }))
    .toBeVisible();
  await panel.getByRole("button", { name: "Memory", exact: true }).click();
  await expect.element(panel.getByText("Nothing saved yet")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(panel).not.toBeInTheDocument();
  await chatTools().click();
  await expect.element(page.getByRole("menuitem", { name: "Side chats" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("menuitem", { name: "New project chat" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Memory", exact: true }).click();
  await expect.element(panel.getByRole("button", { name: "Saved notes" })).toBeVisible();
  await panel.getByRole("button", { name: "Close profile" }).click();
  await chatTools().click();
  await page.getByRole("menuitem", { name: "Profile & model" }).click();
  await panel.getByRole("button", { name: "More composer controls" }).click();
  await expect.element(panel).not.toBeInTheDocument();
  await chatTools().click();
  await page.getByRole("menuitemcheckbox", { name: "More composer controls" }).click();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${projectWork.id}`);
});

function privateTeam() {
  const lead = { ...scout(null), kind: "coding" as const, name: "Bolt" };
  const member = {
    ...lead,
    name: "Scout",
    id: "5eaa16c9-aa62-4918-8352-248e53024fe7",
    membership: { leadId: lead.id, role: "Testing" },
  };
  const assignment = (
    title: string,
    leadId: string,
    memberId: string,
  ): OrchestrationV2Subagent => ({
    id: NodeId.make(title),
    threadId: projectWork.id,
    runId: RunId.make("lead-turn"),
    parentNodeId: NodeId.make("root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: ThreadId.make("child-" + title),
    nativeTaskRef: null,
    prompt: "Act as the test sub-agent for this task.\n\nReproduce the problem",
    progress: "Checking the renderer.",
    title,
    model: null,
    status: "running",
    result: null,
    startedAt: null,
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-03-17T19:12:28.000Z"),
    botAssignment: {
      lead: { id: leadId, revision: 1 },
      member: { id: memberId, name: "Scout", role: "Testing", revision: 1 },
      projectId: PROJECT_ID,
      automatic: true,
      sourceRevision: "a".repeat(40),
    },
  });
  const subagents = [
    assignment("Write a regression test", lead.id, member.id),
    assignment("Other lead work", member.id, member.id),
    assignment("Other Scout work", lead.id, lead.id),
  ];
  return { lead, member, subagents };
}

it.each(["old host", "current host", "different lead", "different project"])(
  "opens the saved assignment and checks side chat support on a %s",
  async (scenario) => {
    const { lead, member, subagents } = privateTeam();
    const runId = projectWork.runs[0]!.id;
    const task = subagents[scenario === "different lead" ? 1 : 0]!;
    const completed = {
      ...task,
      runId,
      status: "completed" as const,
      ...(scenario === "different project" && {
        botAssignment: { ...task.botAssignment!, projectId: ProjectId.make("elsewhere") },
      }),
    };
    const supported = scenario === "current host";
    const item = {
      ...assistantItem(projectWork.id, runId, "assignment", 2, ""),
      type: "subagent" as const,
      subagentId: completed.id,
      origin: completed.origin,
      driver: completed.driver,
      providerInstanceId: completed.providerInstanceId,
      childThreadId: completed.childThreadId,
      title: completed.title,
      prompt: completed.prompt,
      result: "Checked both frames.",
    };
    using _environment = installFakeEnvironment(
      [{ ...projectWork, subagents: [completed], items: [...projectWork.items, item] }],
      {
        bots: { bots: [lead], connectors: [], teammates: [member] },
        botProjectChats: true,
        botTeams: true,
        botSideChats: scenario !== "old host",
      },
    );
    await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
    const summary = page.getByRole("button", { name: "1 subagent finished" });
    await expect.element(summary).toBeVisible();
    const shortcut = page.getByRole("button", { name: "Side chat", exact: true });
    if (supported) await expect.element(shortcut).toBeVisible();
    else await expect.element(shortcut).not.toBeInTheDocument();
    await summary.click();
    await expect
      .element(page.getByRole("button", { name: `Scout · ${task.title} · Finished` }))
      .toBeEnabled();
    const chat = page.getByRole("button", { name: /^Open side chat · Scout/ });
    if (supported) await expect.element(chat).toBeVisible();
    else await expect.element(chat).not.toBeInTheDocument();
  },
);

it("keeps a private team beside its chat and covers only the narrow layout", async () => {
  const { lead, member, subagents } = privateTeam();
  const note = {
    ...assistantItem(projectWork.id, projectWork.runs[0]!.id, "shared", 3, ""),
    type: "system_notice" as const,
    level: "info" as const,
    message: "Only the chosen answer",
    sideShare: { leadId: lead.id, taskId: subagents[0]!.id, name: "Scout", edited: true },
  };
  using _environment = installFakeEnvironment(
    [
      { ...projectWork, subagents, items: [...projectWork.items, note] },
      ...[lead.id, member.id].map((leadId) => ({
        ...threadWithHistory("member-" + leadId, 1),
        title: leadId === lead.id ? "Inspect the playback controls" : "Another team's private chat",
        bot: { ...projectWork.bot!, id: member.id, leadId },
      })),
    ],
    {
      bots: {
        bots: [lead],
        connectors: [],
        teammates: [
          member,
          {
            ...member,
            name: "Other",
            id: "ba062440-ac81-4dfe-a23c-d0a691c60cf7",
            membership: { leadId: member.id, role: "Review" },
          },
        ],
      },
      botProjectChats: true,
      botTeams: true,
      botDelegationPolicy: true,
      botSideChats: true,
    },
  );
  const writes: BotWrite[] = [];
  using _write = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
    writes.push(input);
    return Effect.succeed({ id: lead.id, revision: lead.revision + 1 });
  });
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  const reads: unknown[] = [];
  using _profile = answerRpc(WS_METHODS.botsGet, (input) => {
    reads.push(input);
    const document: BotDocument = {
      ...member,
      soul: "Check the edges.",
      memoryMode: "manual",
      notes: [PROJECT_ID, ProjectId.make("elsewhere")].map((projectId, index) => ({
        id: index ? member.id : lead.id,
        version: index ? lead.id : member.id,
        sourceThreadId: projectWork.id,
        status: "active",
        text: index ? "A different project" : "Keep the subtitles in sync.",
        updatedAt: "2026-12-30T11:00:00Z",
        projectId,
      })),
      grants: [],
    };
    return Effect.succeed(document);
  });
  await chatTools().click();
  await page.getByRole("menuitem", { name: "Side chats", exact: true }).click();
  const list = page.getByRole("dialog", { name: "Side chats" });
  await expect.element(list.getByRole("button", { name: /Write a regression test/ })).toBeVisible();
  await expect
    .element(list.getByRole("button", { name: /Write a regression test.*Checking the renderer/ }))
    .toBeVisible();
  await expect.element(list.getByText(/Other lead/)).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(list).not.toBeInTheDocument();
  const toggle = page.getByRole("button", { name: "Team", exact: true });
  const panel = page.getByRole("complementary", { name: "Bolt’s team" });
  await toggle.click();
  await expect.element(panel.getByRole("button", { name: "Manage Scout" })).toBeVisible();
  await expect.element(panel.getByText("Other")).not.toBeInTheDocument();
  await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
  const automatic = panel.getByRole("switch", { name: "Automatic delegation" });
  await expect.element(automatic).toBeChecked();
  await automatic.click();
  await vi.waitFor(() =>
    expect(writes).toEqual([
      { type: "delegation", id: lead.id, revision: lead.revision, automatic: false },
    ]),
  );
  await panel.getByRole("button", { name: "Manage Scout" }).click();
  await expect.element(panel.getByText("Check the edges.")).toBeVisible();
  expect(reads).toEqual([{ id: member.id, leadId: lead.id }]);
  await expect.element(panel.getByText("Keep the subtitles in sync.")).toBeVisible();
  await expect.element(panel.getByText("A different project")).not.toBeInTheDocument();
  {
    const downloads: string[] = [];
    using _download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.download).toBe("loopy-notes.txt");
      downloads.push(this.href);
    });
    await panel.getByRole("button", { name: "Download saved notes" }).click();
    expect(downloads).toHaveLength(1);
    const file = await fetch(downloads[0]!);
    expect(await file.text()).toBe("Bolt’s Scout · render\n\nKeep the subtitles in sync.\n");
  }
  const turn = {
    runId: RunId.make("child-run"),
    providerTurnId: ProviderTurnId.make("child-turn"),
  };
  const posts: Array<{ target: AssignmentChat; input: SideInput }> = [];
  using _posts = answerRpc(WS_METHODS.botsSidePost, (request: (typeof posts)[number]) => {
    posts.push(request);
    return Effect.succeed({
      ...request.input,
      sentAt: "2026-03-17T19:14:12Z",
      reply: { type: "sent" as const },
    });
  });
  const followUps: FollowUpCheck[] = [];
  using _follow = answerRpc(WS_METHODS.botsSideCheck, (request: FollowUpCheck) => {
    followUps.push(request);
    return Effect.succeed({
      ...request,
      action: "guide" as const,
      sentAt: "2026-03-17T19:18:12Z",
      reply: { type: "sent" as const },
    });
  });
  let transcript = (_: SideSnapshot["messages"], _access?: SideSnapshot["access"]) => {};
  using _side = answerRpc(WS_METHODS.botsSideFeed, () =>
    Stream.callback<SideSnapshot>((queue) =>
      Effect.sync(() => {
        transcript = (messages, access) =>
          void Queue.offerUnsafe(queue, { messages, access: access ?? { mode: "answer", turn } });
        transcript([]);
      }),
    ),
  );
  const shared: ShareSideMessage[] = [];
  using _shares = answerRpc(WS_METHODS.botsSideShare, (selection: ShareSideMessage) => {
    shared.push(selection);
    return Effect.void;
  });
  await panel.getByText("Write a regression test").click();
  const side = page.getByRole("complementary", { name: "Side chat with Scout" });
  await expect.element(side.getByRole("log")).toHaveTextContent("Reproduce the problem");
  await expect.element(side.getByRole("log")).not.toHaveTextContent("Act as");
  await expect.element(side.getByText("render · Write a regression test")).toBeVisible();
  const input = side.getByRole("textbox", { name: "Side message to Scout" });
  await page.viewport(1160, 790);
  await vi.waitFor(() => {
    const header = document.querySelector(".messenger-header")!;
    const start = header.querySelector(".messenger-team")!.getBoundingClientRect();
    const end = header.querySelector(".messenger-header-end")!.getBoundingClientRect();
    const title = header.querySelector(".messenger-chat-pill")!.getBoundingClientRect();
    expect(title.left).toBeGreaterThan(start.right);
    expect(title.right).toBeLessThan(end.left);
    expect(Math.abs(title.left - start.right - (end.left - title.right))).toBeLessThan(1);
  });
  await page.viewport(1360, 880);
  const hint = side.getByRole("button", { name: "Check another edge case" });
  const questionHint = side.getByRole("button", { name: "What have you found?" });
  await expect.element(hint).toBeVisible();
  await expect.element(questionHint).toBeVisible();
  await expect.element(input).toHaveAttribute("placeholder", "Message Scout…");
  transcript([], { mode: "progress", turn: null });
  await expect.element(input).toHaveAttribute("placeholder", "Ask for recorded progress…");
  await expect.element(hint).not.toBeInTheDocument();
  await expect.element(questionHint).toBeVisible();
  transcript([], { mode: "archived", turn: null });
  await expect.element(input).not.toBeInTheDocument();
  await expect.element(side.getByText("Archived")).toBeVisible();
  transcript([]);
  await expect.element(hint).toBeVisible();
  expect(posts).toEqual([]);
  const accent = getComputedStyle(hint.element()).color;
  await hint.hover();
  expect(getComputedStyle(hint.element()).color).toBe(accent);
  await input.fill("Scout only");
  await expect.element(hint).not.toBeInTheDocument();
  await expect.element(questionHint).not.toBeInTheDocument();
  const resumes: ResumeAssignment[] = [];
  using _resume = answerRpc(WS_METHODS.botsResumeAssignment, (request: ResumeAssignment) => {
    resumes.push(request);
    return Effect.void;
  });
  const pausedRunId = RunId.make("paused-scout");
  const resume = side.getByRole("button", { name: "Resume", exact: true });
  await expect.element(resume).not.toBeInTheDocument();
  await act(() =>
    emitThreadEvent(projectWork.id, {
      type: "subagent.updated",
      payload: { ...subagents[0]!, status: "failed", botResultBlocked: "access" },
    }),
  );
  await expect.element(side.getByText(/Access changed/)).toBeVisible();
  await expect.element(side.getByText("Archived")).toBeVisible();
  await side.getByRole("button", { name: "Side chats", exact: true }).click();
  const blockedList = page.getByRole("dialog", { name: "Side chats" });
  await expect
    .element(blockedList.getByRole("button", { name: /Write a regression test.*Access changed/ }))
    .toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(blockedList).not.toBeInTheDocument();
  await expect.element(input).not.toBeInTheDocument();
  await expect.element(resume).not.toBeInTheDocument();
  expect(posts).toEqual([]);
  await act(() =>
    emitThreadEvent(projectWork.id, {
      type: "subagent.updated",
      payload: {
        ...subagents[0]!,
        status: "interrupted",
        botPause: {
          runId: pausedRunId,
          branch: "check",
          worktreePath: "/test/check",
          runtimeMode: "approval-required",
          interactionMode: "default",
        },
      },
    }),
  );
  await expect.element(side.getByText(/I’m paused/)).toBeVisible();
  await expect.element(resume).not.toBeInTheDocument();
  await expect.element(input).toHaveValue("Scout only");
  await input.fill("");
  await expect.element(resume).toBeVisible();
  await expect.element(hint).not.toBeInTheDocument();
  expect(resumes).toEqual([]);
  await resume.click();
  await vi.waitFor(() =>
    expect(resumes).toMatchObject([
      {
        pausedRunId,
        target: { taskId: subagents[0]!.id, childThreadId: subagents[0]!.childThreadId },
      },
    ]),
  );
  expect(posts).toEqual([]);
  await input.fill("Scout only");
  await act(() =>
    emitThreadEvent(projectWork.id, { type: "subagent.updated", payload: subagents[0]! }),
  );
  await expect.element(resume).not.toBeInTheDocument();
  await expect.element(input).toHaveValue("Scout only");
  await input.fill("");
  await expect.element(hint).toBeVisible();
  await expect.element(questionHint).toBeVisible();
  await input.fill("Scout only");
  await side.getByRole("button", { name: "Side chats", exact: true }).click();
  const directory = page.getByRole("dialog", { name: "Side chats" });
  await expect.element(directory.getByText("render · Review the sidebar changes")).toBeVisible();
  await expect.element(directory.getByText(/Other lead/)).not.toBeInTheDocument();
  await expect.element(directory.getByText("Direct chats")).toBeVisible();
  await expect
    .element(
      directory.getByRole("button", { name: /Scout · Inspect the playback controls.*Private/ }),
    )
    .toBeVisible();
  await expect.element(directory.getByText(/Another team's private chat/)).not.toBeInTheDocument();
  const current = directory.getByRole("button", { name: /Write a regression test.*Draft/ });
  await expect.element(current).toHaveAttribute("aria-current", "page");
  await userEvent.keyboard("{Escape}");
  await expect.element(directory).not.toBeInTheDocument();
  await expect.element(input).toHaveValue("Scout only");
  await side.getByRole("button", { name: "Side chats", exact: true }).click();
  await current.click();
  await page.getByRole("button", { name: "Close side chat" }).click();
  await toggle.click();
  await panel.getByRole("button", { name: "Open Scout chat" }).click();
  await expect.element(input).toHaveValue("Scout only");
  await input.fill("What have you tried?");
  await userEvent.keyboard("{Enter}");
  await expect.element(input).toHaveValue("");
  await input.fill("Also test when every caption is hidden.");
  await side.getByRole("button", { name: "Send message" }).click();
  await expect.element(input).toHaveValue("");
  await side.getByRole("button", { name: "Check another edge case" }).click();
  await vi.waitFor(() => expect(posts).toHaveLength(3));
  expect(posts[0]?.target).toEqual({
    taskId: subagents[0]?.id,
    runId: subagents[0]?.runId,
    threadId: projectWork.id,
    childThreadId: subagents[0]?.childThreadId,
    assignment: subagents[0]?.botAssignment,
  });
  expect(posts.every(({ target }) => target.childThreadId === subagents[0]?.childThreadId)).toBe(
    true,
  );
  expect(posts.map(({ input: { action, turn } }) => ({ action, turn }))).toStrictEqual([
    { action: "ask", turn: undefined },
    { action: "guide", turn },
    { action: "guide", turn },
  ]);
  expect(new Set(posts.map(({ input }) => input.id)).size).toEqual(3);
  const { target, input: question } = posts[0]!;
  const reply = {
    ...question,
    sentAt: "2026-03-17T19:15:12Z",
    reply: { type: "answer" as const, text: "I tried a hidden caption." },
  };
  transcript([
    {
      ...posts[1]!.input,
      sentAt: reply.sentAt,
      reply: { type: "unavailable", reason: "checkout" },
    },
  ]);
  await expect
    .element(
      side.getByText("I couldn’t verify this working copy. Check the branch before trying again."),
    )
    .toBeVisible();
  await expect.element(side.getByRole("button", { name: "Check another edge case" })).toBeVisible();
  transcript([{ ...reply, reply: { type: "progress", text: "Checking the renderer." } }]);
  await expect.element(side.getByText("Recorded progress")).toBeVisible();
  expect(side.getByRole("log").element().textContent).toMatch(
    /Reproduce the problem.*What have you tried\?.*Checking the renderer\./s,
  );
  await expect.element(side.getByRole("button", { name: "Check another edge case" })).toBeVisible();
  transcript([reply]);
  await expect.element(side.getByText(reply.reply.text)).toBeVisible();
  const share = side.getByRole("button", { name: "Share with Bolt" });
  await share.click();
  const preview = page.getByRole("dialog", { name: "Share with Bolt" });
  await expect.element(preview.getByRole("textbox")).toHaveValue(reply.reply.text);
  await expect
    .element(preview.getByText(/Only this message goes to render · Review the sidebar changes/))
    .toBeVisible();
  await preview.getByRole("button", { name: "Cancel" }).click();
  expect(shared).toHaveLength(0);
  await share.click();
  await preview.getByRole("textbox").fill("  ");
  const approve = preview.getByRole("button", { name: "Share message" });
  await expect.element(approve).toBeDisabled();
  await preview.getByRole("textbox").fill("  Try all hidden tracks. ");
  await approve.click();
  await expect.element(preview).not.toBeInTheDocument();
  expect(shared).toEqual([{ target, id: question.id, text: "Try all hidden tracks." }]);
  const bookmark = side.getByRole("button", { name: "Save a note for Scout" });
  await bookmark.click();
  const memory = page.getByRole("dialog", { name: "Save a note" });
  await expect.element(memory.getByRole("textbox")).toHaveValue(reply.reply.text);
  await expect
    .element(memory.getByText("Only Bolt’s Scout in render can use this note."))
    .toBeVisible();
  await memory.getByRole("button", { name: "Cancel" }).click();
  expect(writes).toHaveLength(1);
  transcript([{ ...reply, shared: true }]);
  await bookmark.click();
  await memory.getByRole("textbox").fill("  Try transparent frames.  ");
  await memory.getByRole("button", { name: "Save note" }).click();
  await expect.element(memory).not.toBeInTheDocument();
  expect(writes.at(-1)).toEqual({
    type: "memory",
    id: member.id,
    leadId: lead.id,
    revision: member.revision,
    change: {
      action: "remember",
      projectId: PROJECT_ID,
      sourceThreadId: null,
      text: "Try transparent frames.",
    },
  });
  expect(shared).toHaveLength(1);
  await expect.element(side.getByText("Shared with Bolt")).toBeVisible();
  await expect.element(share).not.toBeInTheDocument();
  const check = {
    runId: target.runId,
    checkpointId: CheckpointId.make("finished"),
    revision: "c".repeat(40),
  };
  const done = { mode: "answer" as const, turn: null, check };
  const follow = side.getByRole("button", { name: "Follow-up · Test edge case" });
  await input.fill("Check the final frame");
  transcript([], done);
  await expect.element(input).toHaveAttribute("placeholder", "Ask about the result…");
  await expect.element(side.getByText("Shared with Bolt")).not.toBeInTheDocument();
  await side.getByRole("button", { name: "Send message" }).click();
  await vi.waitFor(() => expect(posts.at(-1)?.input.turn).toEqual(turn));
  await expect.element(follow).toBeVisible();
  expect(followUps).toHaveLength(0);
  await follow.click();
  await vi.waitFor(() =>
    expect(followUps).toEqual([
      { target, id: expect.any(String), text: "Check another edge case", check },
    ]),
  );
  const sent = {
    ...followUps[0]!,
    sentAt: reply.sentAt,
    action: "guide" as const,
    reply: { type: "sent" as const },
  };
  transcript([sent], done);
  await expect
    .element(side.getByText("Follow-up started in a separate working copy."))
    .toBeVisible();
  await expect.element(follow).not.toBeInTheDocument();
  const completed = { ...subagents[0]!, status: "completed" as const, result: "Frame 14 passed." };
  await act(() =>
    emitThreadEvent(projectWork.id, { type: "subagent.updated", payload: completed }),
  );
  await expect.element(side.getByText("Frame 14 passed.")).toBeVisible();
  transcript([sent], { mode: "archived", turn: null });
  await expect.element(side.getByText("Frame 14 passed.")).not.toBeInTheDocument();
  expect(followUps).toHaveLength(1);
  await act(() =>
    emitThreadEvent(projectWork.id, { type: "subagent.updated", payload: subagents[0]! }),
  );
  transcript([sent], done);
  await page.getByRole("button", { name: "Close side chat" }).click();
  await expect.element(page.getByText("Only the chosen answer")).toBeVisible();
  await page.getByRole("button", { name: /Shared from Scout · edited by you/ }).click();
  await expect.element(side.getByText("render · Write a regression test")).toBeVisible();
  await side.getByRole("button", { name: "Memory" }).click();
  await expect.element(panel.getByText("Write a regression test")).toBeVisible();
  await expect.element(panel.getByText("render · Review the sidebar changes")).toBeVisible();
  await expect.element(panel.getByText(/^Other (Scout|lead) work$/)).not.toBeInTheDocument();
  await expect.element(panel.getByRole("button", { name: "Message Scout" })).toBeVisible();
  await panel.getByRole("button", { name: "Add note" }).click();
  const notes = page.getByRole("dialog", { name: "Save a note" });
  await expect
    .element(notes.getByText("Only Bolt’s Scout in render can use this note."))
    .toBeVisible();
  await notes.getByRole("textbox").fill("  ");
  await notes.getByRole("button", { name: "Save note" }).click();
  await expect.element(notes.getByRole("alert")).toHaveTextContent("Add a note first.");
  expect(writes).toHaveLength(2);
  await notes.getByRole("textbox").fill("  Same frame  ");
  await notes.getByRole("button", { name: "Save note" }).click();
  await expect.element(notes).not.toBeInTheDocument();
  expect(writes.at(-1)).toEqual({
    type: "memory",
    id: member.id,
    leadId: lead.id,
    revision: member.revision,
    change: { action: "remember", text: "Same frame", projectId: PROJECT_ID, sourceThreadId: null },
  });
  await panel.getByRole("button", { name: "Back" }).click();
  await expect.element(automatic).toBeVisible();
  await page.viewport(800, 790);
  await expect.element(panel).not.toHaveAttribute("data-overlay");
  await page.viewport(480, 790);
  await expect.element(panel).toHaveAttribute("data-overlay", "true");
  await expect
    .element(page.getByRole("button", { name: "Toggle main sidebar" }))
    .not.toBeInTheDocument();
  await panel.getByRole("button", { name: "Close" }).click();
  await expect.element(panel).not.toBeInTheDocument();
  await expect.element(toggle).toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
});

it("opens independent project drafts for one coding agent without starting work", async () => {
  const initial = useComposerDraftStore.getState();
  using _store = { [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true) };
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  const bot = { ...scout(null), kind: "coding" as const, name: "Bolt", toolCount: 1 };
  using _environment = installFakeEnvironment([projectWork], {
    bots: { bots: [bot], connectors: [] },
    botProjectChats: true,
  });
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  await expect
    .element(page.getByRole("heading", { name: "Bolt", exact: true }).first())
    .toBeInTheDocument();
  const dialog = page.getByRole("dialog");
  for (const shared of [false, true]) {
    await page.getByRole("button", { name: "New chat with Bolt" }).click();
    const picker = dialog.getByRole("combobox", { name: "Target project" });
    await expect.element(picker).toHaveTextContent("render");
    await picker.click();
    await page.getByRole("option", { name: "render", exact: true }).click();
    await expect
      .element(dialog.getByText(shared ? "2 other chats in render" : "1 other chat in render"))
      .toBeVisible();
    if (!shared) await dialog.getByPlaceholder("Name this task").fill("  Caption export  ");
    await dialog.getByRole("button", { name: /own history and working copy/ }).click();
    const apps = dialog.getByRole("checkbox", { name: "Use connected apps" });
    await expect.element(apps).not.toBeChecked();
    if (shared) {
      await dialog.getByText("Shared checkout").click();
      await apps.click();
    }
    await dialog.getByRole("button", { name: "Create chat", exact: true }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    const store = useComposerDraftStore.getState();
    const id = DraftId.make(app.router.state.location.pathname.split("/").at(-1)!);
    expect(store.getDraftSession(id)).toMatchObject({
      environmentId: ENVIRONMENT_ID,
      projectId: PROJECT_ID,
      envMode: shared ? "local" : "worktree",
      bot: { id: bot.id, home: false },
    });
    expect(store.getDraftSession(id)?.chatName).toBe(shared ? undefined : "Caption export");
    expect(store.getDraftSession(id)?.bot?.connectorAccess).toBe(shared ? undefined : "none");
    await act(() => store.setPrompt(id, shared ? "Second" : "First"));
  }
  const store = useComposerDraftStore.getState();
  const ids = Object.keys(store.draftThreadsByThreadKey);
  expect(ids.map((key) => store.getComposerDraft(DraftId.make(key))?.prompt)).toEqual([
    "First",
    "Second",
  ]);
  const list = page.getByTestId("sidebar-bots");
  expect(document.querySelector("[data-thread-window-bar]")).toBeNull();
  await expect.element(list.getByText("3 chats", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await expect.element(dialog.getByText("Caption export", { exact: true })).toBeVisible();
  await expect.element(dialog.getByText("Second", { exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await list.getByRole("button", { name: "Search chats" }).click();
  await dialog.getByRole("searchbox").fill("render First");
  await expect.element(dialog.getByText("Second", { exact: true })).not.toBeInTheDocument();
  await dialog.getByText("Caption export", { exact: true }).click();
  await vi.waitFor(() => expect(app.router.state.location.pathname).toBe(`/draft/${ids[0]}`));
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("First");
  const surface = () =>
    page.getByTestId("composer-editor").element().closest("[data-home-composer]");
  expect(surface()).not.toBeNull();
  await chatTools().click();
  const controls = page.getByRole("menuitemcheckbox", { name: "More composer controls" });
  await controls.click();
  await vi.waitFor(() => expect(surface()).toBeNull());
  await userEvent.keyboard("{Escape}");
  await chatTools().click();
  await controls.click();
  await vi.waitFor(() => expect(surface()).not.toBeNull());
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("First");
  await expect
    .element(page.getByRole("button", { name: /Switch chats · render · Caption export/ }))
    .toBeVisible();
  const terminal = page.getByRole("button", { name: "Toggle terminal drawer" });
  await terminal.click();
  const waiting = page.getByText(/The terminal will open/);
  await expect.element(waiting).toBeVisible();
  await chatTools().click();
  await page.getByRole("menuitem", { name: /^Hide terminal/ }).click();
  await expect.element(waiting).not.toBeInTheDocument();
  await chatTools().click();
  await page.getByRole("menuitem", { name: /^Terminal/ }).click();
  await expect.element(waiting).toBeVisible();
  expect(document.querySelector("[data-terminal-owner=drawer]")).toBeNull();
  const switcher = page.getByRole("button", { name: /Switch chats · render/ });
  await switcher.click();
  await expect.element(page.getByText("Chats with Bolt", { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("menuitem", { name: /Caption export.*Ready to start/ }))
    .toHaveAttribute("aria-current", "page");
  await page.getByRole("menuitem", { name: "Rename this chat" }).click();
  const name = dialog.getByRole("textbox", { name: "Chat name" });
  await expect.element(name).toHaveValue("Caption export");
  await name.fill("Visible captions");
  await userEvent.keyboard("{Enter}");
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(list.getByText("Visible captions")).toBeVisible();
  await switcher.click();
  await page.getByRole("menuitem", { name: /Second/ }).click();
  await expect.element(waiting).not.toBeInTheDocument();
  await expect.element(terminal).toHaveAttribute("aria-pressed", "false");
  await list.getByText("Visible captions", { exact: true }).click();
  await expect.element(waiting).toBeVisible();
  await terminal.click();
  await expect.element(waiting).not.toBeInTheDocument();
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("First");
  expect(sidebarRow(projectWork.id)).toBeNull();
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await expect.element(list).not.toBeInTheDocument();
  await expect.element(switcher).not.toBeInTheDocument();
  await vi.waitFor(() => expect(sidebarRow(projectWork.id)).not.toBeNull());
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect.element(list).toBeVisible();
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("First");
  await expect.element(switcher).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Bolt details" })).toBeVisible();
  const other = store.getDraftSession(DraftId.make(ids[1]!))!;
  await act(() =>
    emitThreadShell({
      ...threadWithHistory(other.threadId, 1),
      title: "Saved second chat",
      bot: { ...projectWork.bot!, connectorAccess: "none" },
    }),
  );
  await expect.element(list.getByText("Saved second chat", { exact: true })).toBeVisible();
  await expect.element(list.getByText("Second", { exact: true })).not.toBeInTheDocument();
  expect(list.element().querySelectorAll("[data-agent-chat]")).toHaveLength(3);
  await expect.element(list.getByText("3 chats", { exact: true })).toBeVisible();
  await list.getByText(projectWork.title, { exact: true }).click();
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${projectWork.id}`),
  );
  expect(dispatchedCommands().filter((item) => item.type === "message.dispatch")).toEqual([]);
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

it("keeps Home and the editor available when switching layouts and searching threads", async () => {
  const drafts = useComposerDraftStore.getState();
  using _drafts = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
  });
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${home.id}`, {
    boringSidebarEnabled: false,
  });
  const layout = page.getByRole("button", { name: "Sidebar layout" });
  const editor = page.getByTestId("composer-editor");
  await expect.element(layout).toHaveTextContent("Inbox");
  await editor.click();
  await userEvent.keyboard("Still here");
  await expect.element(editor).toHaveTextContent("Still here");
  await expect.element(chatTools()).toHaveAttribute("aria-expanded", "false");
  expect(editor.element().closest("[data-home-composer]")).not.toBeNull();
  (chatTools().element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  const brief = page.getByRole("button", { name: "Brief me" });
  await expect.element(brief).toBeVisible();
  const briefButton = brief.element();
  await chatTools().click();
  await expect.element(chatTools()).toHaveAttribute("aria-expanded", "false");
  expect(briefButton).not.toBeVisible();
  for (const name of ["Projects", "Inbox"]) {
    await layout.click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
    await expect.element(layout).toHaveAttribute("aria-expanded", "false");
    await expect.element(layout).toHaveTextContent(name);
    await expect
      .element(page.getByRole("button", { name: "Open Jira Scout Home" }))
      .toHaveAttribute("aria-current", "page");
  }
  const search = page.getByRole("combobox", { name: "Search threads" });
  await search.click();
  await expect.element(search).toHaveFocus();
  await userEvent.keyboard("Review");
  await expect.element(search).toHaveValue("Review");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(editor).toHaveTextContent("Still here");
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${home.id}`);
});

it("keeps the project bot and its tools in the composer without replacing the draft", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    privateFixes: true,
  });
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [] }).pipe(Stream.concat(Stream.never)),
  );
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });
  const editor = page.getByTestId("composer-editor");
  const bot = page.getByRole("button", { name: "Bot settings" });
  await expect.element(bot).toHaveTextContent("Jira Scout");
  await editor.click();
  await userEvent.keyboard("Keep my branch");
  const shell = editor.element().closest("[data-slot=composer-shell]")!;
  expect(shell.contains(bot.element())).toBe(true);
  expect(shell.contains(chatTools().element())).toBe(true);
  await chatTools().click();
  await expect.element(page.getByRole("menuitem", { name: "Memory" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Attach files" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Checkout demo" }).click();
  await expect.element(page.getByRole("textbox", { name: "Bug report" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(editor).toHaveTextContent("Keep my branch");
});

it.each([
  { layout: "Inbox", boringSidebarEnabled: false },
  { layout: "Projects", boringSidebarEnabled: true },
])(
  "keeps direct coding in the project composer in $layout",
  async ({ layout, boringSidebarEnabled }) => {
    const coding = { ...threadWithHistory(`provider-only-${layout}`, 1), branch: "review/cart" };
    using _environment = installFakeEnvironment([coding], { bots: directory(null) });
    await using _app = await renderApp(`/${ENVIRONMENT_ID}/${coding.id}`, { boringSidebarEnabled });
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    const shell = editor.element().closest("[data-slot=composer-shell]")!;
    await vi.waitFor(() => expect(shell).toHaveAttribute("data-project-composer"));
    await vi.waitFor(() => expect(shell.textContent).toContain("review/cart"));
    await expect
      .element(page.getByRole("button", { name: "Bot settings" }))
      .not.toBeInTheDocument();
    await editor.click();
    await userEvent.keyboard("Check the cart");
    await expect.element(page.getByRole("button", { name: "Submit message" })).toBeEnabled();
    await expect.element(editor).toHaveTextContent("Check the cart");
  },
);

it("keeps checkout, access and provider controls together in a wide coding draft", async () => {
  using _environment = installFakeEnvironment([], { bots: directory(null) });
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  const id = DraftId.make("provider-draft");
  initial.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), id, {
    threadId: ThreadId.make("new-code"),
  });
  await using _app = await renderApp(`/draft/${id}`, { boringSidebarEnabled: false });
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByRole("button", { name: "Choose bot" })).toBeVisible();
  const shell = editor.element().closest<HTMLElement>("[data-slot=composer-shell]")!;
  const strip = () => shell.querySelector<HTMLElement>("[data-slot=composer-context-strip]")!;
  const middle = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.y + rect.height / 2;
  };
  const checkWide = () => {
    const controls = shell.querySelector<HTMLElement>("[data-chat-composer-footer-controls]")!;
    expect(strip()).toBeVisible();
    expect(controls).toBeVisible();
    const access = page.getByRole("button", { name: /^Permissions:/ }).element();
    expect(access).toBeVisible();
    expect(Math.abs(middle(access) - middle(controls))).toBeLessThanOrEqual(1);
    expect(strip().getBoundingClientRect().right).toBeLessThanOrEqual(
      controls.getBoundingClientRect().left,
    );
    expect(shell.scrollWidth).toBeLessThanOrEqual(shell.clientWidth + 1);
  };
  await vi.waitFor(checkWide);
  const model = page.getByRole("button", { name: "GPT-5.4", exact: true });
  await model.click();
  await expect.element(page.getByPlaceholder("Search models...")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  const permissions = page.getByRole("button", { name: /^Permissions:/ });
  await permissions.click();
  await expect.element(permissions).toHaveAttribute("aria-expanded", "true");
  await userEvent.keyboard("{Escape}");
  await expect.element(permissions).toHaveAttribute("aria-expanded", "false");
  await page.viewport(390, 844);
  await vi.waitFor(() => {
    expect(strip()).toBeVisible();
    expect(shell.clientWidth).toBeLessThan(390);
    expect(shell.scrollWidth).toBeLessThanOrEqual(shell.clientWidth + 1);
  });
  await page.viewport(1360, 880);
  await vi.waitFor(checkWide);
  await editor.click();
  await userEvent.keyboard("Review guest shipping");
  await expect.element(editor).toHaveTextContent("Review guest shipping");
});

it("opens Home from an empty scratch draft and still recovers a missing draft link", async () => {
  using _environment = installFakeEnvironment([projectWork], { bots: directory(null) });
  const previous = useComposerDraftStore.getState();
  using _store = { [Symbol.dispose]: () => useComposerDraftStore.setState(previous, true) };
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);

  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: true,
  });
  const openHome = page.getByRole("button", { name: "Open Jira Scout Home" });
  const chooseBot = page.getByRole("button", { name: "Choose bot" });
  await expect.element(openHome).toBeVisible();
  const add = page.getByRole("button", { name: "New thread without a project" });
  await act(() => (add.element() as HTMLButtonElement).click());
  await expect.element(chooseBot).toBeVisible();
  const blank = app.router.state.location.pathname;
  expect(blank).toMatch(/^\/draft\//);

  await userEvent.click(openHome);
  await expect.element(page.getByRole("button", { name: "Jira Scout details" })).toBeVisible();
  await expect.element(openHome).toHaveAttribute("aria-current", "page");

  await app.router.navigate({ href: blank });
  await expect.element(chooseBot).toBeVisible();
  expect(app.router.state.location.pathname).not.toBe(blank);
});

it("previews only the granted starter, forgets it on revocation and preserves the composer", async () => {
  const lead = { ...scout(null), kind: "bot" as const };
  const member = {
    ...scout(null),
    id: testScout.id,
    kind: testScout.kind,
    membership: { leadId: BOT_ID, role: testScout.role },
  };
  const coder = {
    ...scout(null),
    id: "7f61d9ae-f81d-4d76-989a-3446c8e44e9d",
    name: "Bolt",
    kind: "coding" as const,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  };
  using _feed = answerRpc(WS_METHODS.botsTeamFeed, () => Stream.make([]));
  let feed = (_items: readonly RepairItem[]) => {};
  using _repairs = answerRpc(WS_METHODS.repairFeed, () =>
    Stream.callback<readonly RepairItem[]>((queue) =>
      Effect.sync(() => {
        feed = (items) => void Queue.offerUnsafe(queue, items);
        feed([]);
      }),
    ),
  );
  const { fix, worker } = checkoutConversation();
  const repairId = fix.job.jobId;
  let request: RepairItem | undefined;
  using _submit = answerRpc(WS_METHODS.repairAction, (input: RepairAction) => {
    if (input.action === "propose") {
      expect(input.request.task).toBe("Fix expired invites");
      expect(JSON.stringify(input)).not.toMatch(
        /Inbox only|Do not send|My own message|sam@example/,
      );
      request = {
        job: {
          ...input.request,
          id: repairId,
          createdAt: fix.job.updatedAt,
          expiresAt: "2099-01-01T00:00:00.000Z",
          workerName: "Bolt",
          projectTitle: "Storefront",
          baseSha: fix.job.baseSha,
          workspaceRoot: fix.job.workspaceRoot,
          worktreePath: null,
          threadId: null,
          runId: null,
          phase: "pending",
          before: null,
        },
        status: null,
      };
      feed([request]);
    } else {
      expect(input).toEqual({ action: "approve", id: repairId });
      if (!request || request.job.phase !== "pending") throw new Error("No proposal");
      feed([
        {
          job: {
            ...request.job,
            phase: "launched",
            threadId: worker.id,
            runId: worker.runs[0]!.id,
          },
          status: "completed",
        },
      ]);
    }
    return Effect.succeed({ id: repairId });
  });
  using _env = installFakeEnvironment([projectWork], {
    bots: { bots: [lead, coder], teammates: [member], connectors: [] },
    botTeams: true,
    botTeamRequests: true,
    projectRepairs: true,
    botProjectChats: true,
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
    botQuickBrief: true,
    botBriefMail: true,
  });
  const store = useComposerDraftStore.getState();
  using _restore = { [Symbol.dispose]: () => useComposerDraftStore.setState(store, true) };
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  const id = DraftId.make("personal-inbox");
  store.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, SCRATCH_PROJECT_ID), id, {
    threadId: ThreadId.make("personal-inbox-draft"),
    bot: { id: BOT_ID, home: true },
  });
  store.setPrompt(id, "My own message");
  const grant = (version: string, mail: boolean): BriefAccess => ({
    version: "empty",
    unavailable: false,
    google: { version, unavailable: false },
    sources: (["mail", "calendar"] as const).map((kind) => ({
      key: kind,
      kind,
      revision: 1,
      label: kind,
      sample: false,
      account: "maya@example.invalid",
      botIds: kind === "calendar" || mail ? [BOT_ID] : [],
      ...(kind === "mail" && mail ? { mail: [{ id: BOT_ID, saveDraft: false, send: true }] } : {}),
    })),
  });
  let update = (_: BriefAccess) => {};
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.callback<BriefAccess>((queue) =>
      Effect.sync(() => {
        update = (value) => void Queue.offerUnsafe(queue, value);
        update(grant("one", true));
      }),
    ),
  );
  const reads: BriefAppsInput[] = [];
  using _apps = answerRpc(WS_METHODS.botsBriefApps, (input: BriefAppsInput) => {
    reads.push(input);
    const key = input.sources[0]!.key;
    const now = "2026-03-08T15:00:00.000Z";
    return Effect.succeed({
      observedAt: now,
      version: "empty",
      googleVersion: input.previewGoogleVersion!,
      entries: [
        {
          source: key,
          id: "thread",
          revision: 1,
          title: key === "mail" ? "Inbox only" : "Gym",
          at: now,
          excerpt: "Sam <sam@example.invalid>\nDo not send to an agent.",
        },
      ],
      drafts: [],
      decisions: [],
      coverage: [{ key, state: "checked", lastSuccess: now, since: now }],
    } satisfies BriefAppsResult);
  });
  const writes: BriefDraftInput[] = [];
  using _draft = answerRpc(WS_METHODS.botsBriefDraft, (input: BriefDraftInput) => {
    writes.push(input);
    const { change, entry, entryRevision, source } = input;
    if (change.type === "discard" || change.type === "dismissMail") return Effect.succeed(null);
    const state = change.type === "confirmMail" ? ("confirmed" as const) : ("review" as const);
    return Effect.succeed({
      entry,
      entryRevision,
      source,
      version: state === "confirmed" ? input.version : writes.length,
      title: "Inbox only",
      review: false,
      text: change.text,
      ...(change.type !== "keep"
        ? { mail: { envelope: change.envelope, state, botRevision: input.revision } }
        : {}),
    } satisfies BriefDraft);
  });
  await using app = await renderApp(`/draft/${id}`);
  const button = (name: string) => page.getByRole("button", { name: new RegExp(name) });
  await expect.element(button("Summarize my inbox")).toBeVisible();
  await act(() =>
    update({
      ...grant("one", true),
      google: { version: "one", unavailable: false, checks: [{ key: "mail", denied: true }] },
    }),
  );
  await expect.element(button("Summarize my inbox")).not.toBeInTheDocument();
  await expect.element(button("What’s on my calendar")).toBeVisible();
  await act(() => update(grant("one", true)));
  await expect.element(button("Help me research something")).not.toBeInTheDocument();
  expect(reads).toEqual([]);
  await button("Summarize my inbox").click();
  await expect.element(page.getByText("Inbox only", { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("region", { name: "maya@example.invalid" }).getByRole("status"))
    .toHaveTextContent("\u2068Sam\u2069 wrote about “\u2068Inbox only\u2069”.");
  expect(reads).toMatchObject([
    { id: BOT_ID, previewGoogleVersion: "one", sources: [{ key: "mail", revision: 1 }] },
  ]);
  for (const label of ["Ask a coding agent", "Ask the team"]) {
    await button(label).click();
    const dialog = page.getByRole("dialog");
    await expect.element(dialog).toBeVisible();
    expect(dialog.element().textContent).not.toMatch(
      /Inbox only|Do not send|My own message|sam@example/,
    );
    for (const box of dialog.element().querySelectorAll("textarea")) expect(box.value).toBe("");
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
  }
  const sidebar = page.getByTestId("sidebar-bots");
  await expect.element(sidebar.getByText("Draft · My own message")).toBeVisible();
  await act(() => store.setPrompt(id, ""));
  await expect.element(sidebar.getByText(/I can help with a reply/)).toBeVisible();
  expect(writes).toEqual([]);
  const exact = (name: string) => page.getByRole("button", { name, exact: true });
  await exact("Draft a reply").click();
  await expect.element(page.getByText("Private draft", { exact: true })).toBeVisible();
  await exact("Review email").click();
  const dialog = page.getByRole("dialog", { name: "Review email" });
  const to = dialog.getByRole("textbox", { name: "To", exact: true });
  await expect.element(to).toHaveValue("");
  const envelope = {
    key: "mail",
    version: "one",
    from: "maya@example.invalid",
    to: "editor@example.invalid",
    subject: "New invite",
    operation: "send",
  };
  await to.fill(envelope.to);
  await dialog.getByRole("textbox", { name: "Subject" }).fill(envelope.subject);
  await dialog.getByRole("textbox", { name: "Draft reply" }).fill("I can take a look.");
  await dialog.getByRole("button", { name: "Review email" }).click();
  await expect.element(page.getByText("Send this reply?")).toBeVisible();
  const reviewFlag = sidebar.getByRole("img", { name: "Review email" });
  await expect.element(sidebar.getByText("Review email")).toBeVisible();
  await expect.element(reviewFlag).toHaveAttribute("data-chat-status", "attention");
  await exact("Don’t send").click();
  await expect.element(reviewFlag).not.toBeInTheDocument();
  const restore = exact("Restore draft");
  expect(
    restore.element().compareDocumentPosition(exact("Ask a coding agent").element()) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await restore.click();
  await expect.element(page.getByText("I can take a look.")).toBeVisible();
  await expect.element(exact("Send email")).not.toBeInTheDocument();
  await exact("Review email").click();
  await expect.element(to).toHaveValue("");
  await to.fill(envelope.to);
  await dialog.getByRole("textbox", { name: "Subject" }).fill(envelope.subject);
  await dialog.getByRole("button", { name: "Review email" }).click();
  await expect.element(page.getByText("Send this reply?")).toBeVisible();
  expect(writes.map((w) => w.change.type)).toEqual([
    "keep",
    "reviewMail",
    "discard",
    "keep",
    "reviewMail",
  ]);
  await exact("Send email").click();
  await expect.element(page.getByText("Email sent.")).toBeVisible();
  await expect.element(exact("Send email")).not.toBeInTheDocument();
  expect(writes.at(-1)).toEqual({
    id: BOT_ID,
    revision: lead.revision,
    entry: "thread",
    entryRevision: 1,
    source: { key: "mail", revision: 1 },
    version: 5,
    change: { type: "confirmMail", envelope, text: "I can take a look." },
  });
  expect(writes).toHaveLength(6);
  await page.getByText("Email sent.").click();
  await exact("Dismiss").click();
  await expect.element(page.getByText(/This won’t change anything in Gmail/)).toBeVisible();
  await exact("Cancel").click();
  expect(writes).toHaveLength(6);
  await exact("Dismiss").click();
  await exact("Remove").click();
  await expect.element(exact("Draft a reply")).toBeVisible();
  expect(writes).toHaveLength(7);
  expect(writes.at(-1)).toEqual({
    ...writes[5],
    change: { type: "dismissMail", state: "confirmed" },
  });
  await expect.element(sidebar.getByText(/I can help with a reply/)).toBeVisible();
  await exact("Ask a coding agent").click();
  await page.getByRole("textbox", { name: "Task", exact: true }).fill("Fix expired invites");
  await exact("Review request").click();
  const inbox = page.getByRole("region", { name: "maya@example.invalid" });
  await expect.element(exact("Approve once")).toBeVisible();
  await expect.element(inbox.getByText("Inbox only", { exact: true })).toBeVisible();
  await page.viewport(790, 520);
  const card = inbox.getByRole("region", { name: "Project repair" });
  const shell = page
    .getByTestId("composer-editor")
    .element()
    .closest("[data-slot=composer-shell]")!;
  await vi.waitFor(() => {
    const gap = shell.getBoundingClientRect().top - card.element().getBoundingClientRect().bottom;
    expect(gap).toBeGreaterThanOrEqual(12);
    const actions = exact("Draft a reply").element().getBoundingClientRect();
    expect(actions.top).toBeGreaterThanOrEqual(shell.getBoundingClientRect().top);
    const header = inbox.element().querySelector("[data-chat-stamp]")!.getBoundingClientRect();
    expect(card.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(header.bottom);
  });
  await page.viewport(1160, 790);
  await exact("Approve once").click();
  await expect.element(inbox.getByText("Run complete")).toBeVisible();
  await expect.element(inbox.getByRole("button", { name: "Open in Code" })).toBeVisible();
  await expect
    .element(inbox.getByRole("button", { name: "Ask a coding agent" }))
    .not.toBeInTheDocument();
  await expect.element(inbox.getByRole("button", { name: "Draft a reply" })).toBeVisible();
  expect(reads).toHaveLength(1);
  expect(writes).toHaveLength(7);
  await expect.element(reviewFlag).not.toBeInTheDocument();
  await act(() => update(grant("one", false)));
  await expect.element(inbox).not.toBeInTheDocument();
  await expect.element(exact("Open in Code")).toBeVisible();
  await act(() => feed([]));
  await act(() => update(grant("two", false)));
  await expect.element(sidebar.getByText(/I can help with a reply/)).not.toBeInTheDocument();
  await act(() => store.setPrompt(id, "My own message"));
  await expect.element(page.getByText("Inbox only", { exact: true })).not.toBeInTheDocument();
  await expect.element(button("Summarize my inbox")).not.toBeInTheDocument();
  await expect.element(button("Help me research something")).toBeVisible();
  await button("What’s on my calendar").click();
  await expect.element(page.getByText("Gym", { exact: true })).toBeVisible();
  await expect.element(button("Ask a coding agent")).not.toBeInTheDocument();
  expect(reads.at(-1)).toMatchObject({
    id: BOT_ID,
    previewGoogleVersion: "two",
    sources: [{ key: "calendar", revision: 1 }],
  });
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect.element(button("What’s on my calendar")).toBeVisible();
  expect(reads).toHaveLength(2);
  expect(dispatchedCommands()).toHaveLength(0);
  expect(app.router.state.location.pathname).toBe(`/draft/${id}`);
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("My own message");
});

it.each(["typed", "attached"])(
  "keeps %s private material unsent when using a starter",
  async (kind) => {
    using _environment = installFakeEnvironment([], {
      bots: directory(null),
      botProjectChats: true,
    });
    const store = useComposerDraftStore.getState();
    using _restore = { [Symbol.dispose]: () => useComposerDraftStore.setState(store, true) };
    useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
    const id = DraftId.make("first-week");
    store.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, SCRATCH_PROJECT_ID), id, {
      threadId: ThreadId.make("first-week-draft"),
      bot: { id: BOT_ID, home: true },
    });
    if (kind === "typed") store.setPrompt(id, "Private plans.");
    else {
      const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
      const file = new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "private.png", {
        type: "image/png",
      });
      store.addImage(id, {
        id: "private",
        name: file.name,
        type: "image",
        file,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: "data:image/png;base64," + png,
      });
    }
    await using app = await renderApp(`/draft/${id}`);
    await page.getByRole("button", { name: "Help me plan my week" }).click();
    const prompt =
      kind === "typed" ? "Private plans. Help me plan my week" : "Help me plan my week";
    await expect.element(page.getByTestId("composer-editor")).toHaveTextContent(prompt);
    if (kind === "attached") expect(store.getComposerDraft(id)?.images[0]?.id).toBe("private");
    expect(app.router.state.location.pathname).toBe(`/draft/${id}`);
    expect(dispatchedCommands()).toHaveLength(0);
  },
);

it("keeps an unsent Home draft behind its bot across a reload", async () => {
  using _environment = installFakeEnvironment([], {
    bots: directory(null),
    botBrief: true,
    privateFixes: true,
  });
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [] }).pipe(Stream.concat(Stream.never)),
  );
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

  await using app = await renderApp(`/draft/${projectDraftId}`, { boringSidebarEnabled: false });
  const chooseBot = page.getByRole("button", { name: "Choose bot" });
  await expect.element(chooseBot).toHaveTextContent("No bot");
  await expect
    .element(page.getByText("Use your provider directly, or choose a bot before sending."))
    .toBeVisible();
  await chooseBot.click();
  await expect.element(page.getByRole("menuitem", { name: "No bot" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  const projectComposer = page.getByTestId("composer-editor");
  await expect.element(projectComposer).toHaveTextContent("Fix the flaky login test");
  expect(projectComposer.element().closest("[data-home-composer]")).toBeNull();
  const openHome = page.getByRole("button", { name: "Open Jira Scout Home" });
  await expect.element(openHome).toBeVisible();
  await expect.element(openHome.getByText("Draft · Plan my week")).toBeVisible();
  await expect.element(openHome.getByText("Fix the flaky login test")).not.toBeInTheDocument();
  const drafts = page.getByTestId("sidebar-draft-row");
  await expect.element(drafts).toHaveAccessibleName(/^Fix the flaky login test, Unsent draft/);
  expect(drafts.elements()).toHaveLength(1);

  await userEvent.click(openHome);
  await expect
    .element(
      page.getByText("Your ongoing chat with Jira Scout. Project work stays in its own thread."),
    )
    .toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/draft/${draftId}`);
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Plan my week");
  await expect.element(openHome).toHaveAttribute("aria-current", "page");
  expect(drafts.elements()).toHaveLength(1);
  const brief = page.getByRole("button", { name: "Brief me" });
  const shortcut = brief.element();
  await brief.click();
  await expect.element(page.getByRole("button", { name: "Run once" })).toBeVisible();
  expect(shortcut).not.toBeVisible();
  await revealHomeTools();
  await expect.element(brief).toBeVisible();
  await chatTools().click();
  await page.getByRole("button", { name: "Close brief" }).click();
  await page.getByRole("button", { name: "Checkout demo" }).click();
  await expect.element(page.getByRole("textbox", { name: "Bug report" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Plan my week");

  await app.router.navigate({ href: `/draft/${projectDraftId}` });
  await userEvent.click(openHome);
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Plan my week");
  expect(app.router.state.location.pathname).toBe(`/draft/${draftId}`);
  expect(Object.keys(useComposerDraftStore.getState().draftThreadsByThreadKey)).toHaveLength(2);
});

it("reuses one unsent Home when the palette opens a bot twice before scratch resolves", async () => {
  using _environment = installFakeEnvironment([projectWork], { bots: directory(null) });
  const previous = useComposerDraftStore.getState();
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  try {
    await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
    await expect.element(page.getByRole("button", { name: "Open Jira Scout Home" })).toBeVisible();
    await act(() => openBotPanel({ environmentId: ENVIRONMENT_ID, brief: true }));
    const choose = page
      .getByRole("dialog")
      .getByRole("button", { name: "Jira Scout", exact: true });
    await expect.element(choose).toBeVisible();
    const button = choose.element() as HTMLButtonElement;
    await act(() => {
      button.click();
      button.click();
    });
    await expect
      .element(page.getByRole("button", { name: "Open Jira Scout Home" }))
      .toHaveAttribute("aria-current", "page");
    const drafts = Object.entries(useComposerDraftStore.getState().draftThreadsByThreadKey);
    expect(drafts).toHaveLength(1);
    expect(app.router.state.location.pathname).toBe(`/draft/${drafts[0]![0]}`);
    expect(drafts[0]![1].bot).toEqual({ id: BOT_ID, home: true });
    expect(
      dispatchedCommands().filter(
        (item) => item.type === "thread.create" || item.type === "message.dispatch",
      ),
    ).toEqual([]);
  } finally {
    openBrief(null);
    openBotPanel(null);
    useComposerDraftStore.setState(previous, true);
  }
});

function handoff(name: string, { turns = 1, legacy = false, live = false } = {}) {
  const worker = threadWithHistory(name, 1);
  const history = threadWithHistory(home.id, turns);
  const run = history.runs[Math.floor(turns / 2)]!;
  const card = {
    ...assistantItem(home.id, run.id, "approved-card", run.ordinal * 2, ""),
    type: "thread_created" as const,
    title: "Original title",
    targetThreadId: worker.id,
    targetRunId: worker.runs[0]!.id,
    targetProviderInstanceId: worker.modelSelection!.instanceId,
    targetModel: worker.modelSelection!.model,
  };
  const origin = {
    ...home,
    runs: history.runs,
    items: live ? history.items : [...history.items, card],
  };
  const sibling = threadWithHistory("sibling", 1);
  const environment = installFakeEnvironment(
    [origin, worker, sibling, projectWork],
    legacy
      ? { extraProjects: [{ id: SCRATCH_PROJECT_ID, title: "scratch" }] }
      : { bots: directory(home.id) },
  );
  const drafts = useComposerDraftStore.getState();
  const views = useSplitViews.getState();
  const target = (thread: FakeThread) => ({
    kind: "server" as const,
    threadRef: scopeThreadRef(ENVIRONMENT_ID, thread.id),
  });
  const source = target(home);
  const job = target(worker);
  drafts.setPrompt(source.threadRef, "Unsent at Home");
  drafts.setPrompt(job.threadRef, "Unsent in Code");
  const pair = (other: FakeThread) =>
    layoutThreadSelection([target(sibling), target(other)], { width: 960, height: 720 })!;
  return {
    source,
    card,
    job,
    worker,
    pair,
    [Symbol.dispose]() {
      environment[Symbol.dispose]();
      useComposerDraftStore.setState(drafts, true);
      useSplitViews.setState(views, true);
    },
  };
}

const activePane = () =>
  document.querySelector('[data-thread-pane-active="true"]')?.getAttribute("data-thread-pane");
const homePath = `/${ENVIRONMENT_ID}/${home.id}`;

it("searches from Split, excludes Home and keeps the coding draft focused", async () => {
  using fixture = handoff("second-project");
  useSplitViews.setState(emptyViews, true);
  const source = scopeThreadRef(ENVIRONMENT_ID, projectWork.id);
  useComposerDraftStore.getState().setPrompt(source, "Keep my review draft");
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });
  const split = page.getByRole("button", { name: "Split", exact: true });
  await expect.element(split).toBeVisible();
  await page.viewport(540, 880);
  await expect.element(split).not.toBeInTheDocument();
  await page.viewport(1360, 880);
  await split.click();
  const option = page.getByRole("option", { name: /Thread second-project/ });
  await expect.element(option).toBeVisible();
  await expect
    .element(page.getByRole("option", { name: /flag at stand-up|Review the sidebar/ }))
    .not.toBeInTheDocument();
  await page.getByPlaceholder("Search threads or projects...").fill("second-project");
  await expect
    .element(page.getByRole("option", { name: /Thread sibling/ }))
    .not.toBeInTheDocument();
  await option.click();
  await vi.waitFor(() => expect(document.querySelectorAll("[data-thread-pane]")).toHaveLength(2));
  expect(activePane()).toBe(scopedThreadKey(source));
  expect(
    document.querySelector('[data-thread-pane-active="false"]')?.getAttribute("data-thread-pane"),
  ).toBe(scopedThreadKey(fixture.job.threadRef));
  expect(
    page
      .getByTestId("composer-editor")
      .elements()
      .some((el) => el.textContent?.includes("Keep my review draft")),
  ).toBe(true);
  expect(useSplitViews.getState().groups).toHaveLength(1);
  await expect.element(split).not.toBeInTheDocument();
});

it("shows the existing project card once when a Home completion report arrives", async () => {
  using fixture = handoff("ordinary");
  useSplitViews.setState(emptyViews, true);
  await using _app = await renderApp(homePath, { boringSidebarEnabled: false });
  const open = page.getByRole("button", { name: "Open in Code" });
  await expect.element(open).toBeVisible();
  const report = {
    ...assistantItem(home.id, home.runs[0]!.id, "completion", 20, ""),
    type: "notification" as const,
    source: { kind: "system" as const },
    outcome: "completed" as const,
    summary: "A project thread finished",
    homeReport: { threadId: fixture.worker.id, runId: fixture.worker.runs[0]!.id },
  };
  await act(() => emitThreadEvent(home.id, { type: "turn-item.updated", payload: report }));
  await act(() =>
    emitThreadEvent(home.id, {
      type: "turn-item.updated",
      payload: {
        ...assistantItem(home.id, home.runs[0]!.id, "notice", 21, ""),
        type: "notification",
        source: { kind: "system" },
        outcome: "completed",
        summary: "An unrelated update",
      },
    }),
  );
  await expect.element(page.getByText("An unrelated update")).toBeVisible();
  await expect.element(page.getByText("A project thread finished")).not.toBeInTheDocument();
  expect(open.elements()).toHaveLength(1);
  const card = open.element().closest("[data-project-thread-status]");
  expect(card?.getAttribute("data-project-thread-status")).toBe("done");
  const next = runningRun(fixture.worker.id, "unrelated-run", 2, "next-request");
  await act(() => emitThreadShell({ ...fixture.worker, runs: [...fixture.worker.runs, next] }));
  await expect.element(page.getByTestId("sidebar-bots")).toBeVisible();
  expect(
    open
      .element()
      .closest("[data-project-thread-status]")
      ?.getAttribute("data-project-thread-status"),
  ).toBe("done");
  await act(() =>
    emitThreadShell({
      ...fixture.worker,
      runs: [...fixture.worker.runs, { ...next, status: "failed" }],
    }),
  );
  expect(
    open
      .element()
      .closest("[data-project-thread-status]")
      ?.getAttribute("data-project-thread-status"),
  ).toBe("done");
});

it("returns from a reviewed project task to the exact coding lead chat without repeating the job", async () => {
  using _restore = freshLaunch();
  const destination = ProjectId.make("other-project");
  const worker = { ...threadWithHistory("approved-cross-project", 1), projectId: destination };
  const run = projectWork.runs[0]!;
  const origin = {
    ...projectWork,
    items: [
      ...projectWork.items,
      {
        ...assistantItem(projectWork.id, run.id, "reviewed-cross-project", 2, ""),
        type: "thread_created" as const,
        title: worker.title,
        targetThreadId: worker.id,
        targetRunId: worker.runs[0]!.id,
        targetProviderInstanceId: worker.modelSelection!.instanceId,
        targetModel: worker.modelSelection!.model,
      },
    ],
  };
  using _environment = installFakeEnvironment([origin, worker, home], {
    extraProjects: [{ id: destination, title: "Export tools" }],
    bots: { bots: [{ ...scout(home.id), kind: "coding" }], connectors: [] },
    botProjectChats: true,
  });
  const drafts = useComposerDraftStore.getState();
  drafts.setPrompt(scopeThreadRef(ENVIRONMENT_ID, origin.id), "Private source note");
  drafts.setPrompt(scopeThreadRef(ENVIRONMENT_ID, worker.id), "Destination note");
  const path = `/${ENVIRONMENT_ID}/${origin.id}`;
  await using app = await renderApp(path);
  const open = page.getByRole("button", { name: "Open in Code" });
  const editor = page.getByTestId("composer-editor");
  await open.click();
  await expect.element(editor).toHaveTextContent("Destination note");
  await page.getByRole("button", { name: "Back to Jira Scout" }).click();
  await expect.element(editor).toHaveTextContent("Private source note");
  expect(app.router.state.location.pathname).toBe(path);
  expect(open.elements()).toHaveLength(1);
  expect(dispatchedCommands().filter((command) => command.type !== "thread.visit")).toEqual([]);
});

it("opens the same approved worker alone, returning to Home with both drafts and the earlier split intact", async () => {
  using fixture = handoff("approved-job", { turns: 7 });
  const saved = addGroup(emptyViews, fixture.pair(projectWork), 1);
  useSplitViews.setState(saved, true);
  await using app = await renderApp(homePath);
  const open = page.getByRole("button", { name: "Open in Code" });
  const back = page.getByRole("button", { name: "Back to Jira Scout" });
  const editor = page.getByTestId("composer-editor");
  await expect.element(open).toBeVisible();
  const viewport = open.element().closest<HTMLElement>(".messages-timeline-scroll")!;
  await vi.waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(0));
  await act(() => viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));
  open.element().scrollIntoView({ block: "center" });
  await vi.waitFor(() =>
    expect(viewport.scrollTop + viewport.clientHeight).toBeLessThan(viewport.scrollHeight - 100),
  );
  const top = open.element().getBoundingClientRect().top;
  for (let visit = 0; visit < 2; visit++) {
    await expect.element(open).toBeVisible();
    expect(open.elements()).toHaveLength(1);
    expect(app.router.state.location.pathname).toBe(homePath);
    await expect.element(editor).toHaveTextContent("Unsent at Home");
    await open.click();
    await expect.element(back).toBeVisible();
    expect(activePane()).toBe(scopedThreadKey(fixture.job.threadRef));
    expect(useSplitViews.getState().current).toBeNull();
    await expect.element(editor).toHaveTextContent("Unsent in Code");
    await back.click();
    await expect.element(open).toBeVisible();
    expect(activePane()).toBe(scopedThreadKey(fixture.source.threadRef));
    expect(useSplitViews.getState().groups).toEqual(saved.groups);
    await vi.waitFor(() =>
      expect(Math.abs(open.element().getBoundingClientRect().top - top)).toBeLessThan(3),
    );
  }
  expect(
    dispatchedCommands().filter(
      (command) => command.type === "thread.create" || command.type === "message.dispatch",
    ),
  ).toEqual([]);
  await page.getByRole("button", { name: /^Split view 1/ }).click();
  await vi.waitFor(() =>
    expect(activePane()).toBe(scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, projectWork.id))),
  );
});

it("focuses an existing worker pane without offering to move it", async () => {
  using fixture = handoff("grouped-job", { live: true });
  const saved = addGroup(emptyViews, fixture.pair(fixture.worker), 0);
  useSplitViews.setState(saved, true);
  await using _app = await renderApp(homePath);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent("Unsent at Home");
  await editor.click();
  for (const title of ["Original title", "Updated title"]) {
    await act(() =>
      emitThreadEvent(home.id, { type: "turn-item.updated", payload: { ...fixture.card, title } }),
    );
  }
  const open = page.getByRole("button", { name: "Open in Code" });
  await expect.element(open).toBeVisible();
  await expect.element(editor).toHaveFocus();
  expect(open.elements()).toHaveLength(1);
  expect(activePane()).toBe(scopedThreadKey(fixture.source.threadRef));
  expect(useSplitViews.getState().groups).toEqual(saved.groups);
  await expect.element(page.getByRole("button", { name: "Open beside" })).not.toBeInTheDocument();
  await open.click();
  await expect.element(page.getByRole("button", { name: "Back to Jira Scout" })).toBeVisible();
  expect(activePane()).toBe(scopedThreadKey(fixture.job.threadRef));
  expect(useSplitViews.getState().groups).toEqual([{ ...saved.groups[0], activeId: 1 }]);
});

it("only pairs Home with an ungrouped job on explicit request when both panes fit", async () => {
  using fixture = handoff("beside-job");
  useSplitViews.setState(emptyViews, true);
  await using _app = await renderApp(homePath);
  const beside = page.getByRole("button", { name: "Open beside" });
  await expect.element(beside).toBeVisible();
  await page.viewport(540, 880);
  await expect.element(beside).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Open in Code" })).toBeVisible();
  expect(useSplitViews.getState().groups).toHaveLength(0);
  await page.viewport(1360, 880);
  await beside.click();
  const back = page.getByRole("button", { name: "Back to Jira Scout" });
  await expect.element(back).toBeVisible();
  expect(activePane()).toBe(scopedThreadKey(fixture.job.threadRef));
  expect(useSplitViews.getState().groups).toHaveLength(1);
  expect(sidebarRow(home.id)).toBeNull();
  expect(document.querySelector("[data-split-views]")?.textContent).not.toContain(home.title);
  expect(document.querySelector("[data-split-views]")?.textContent).toContain("Jira Scout");
  await expect.element(beside).not.toBeInTheDocument();
  await back.click();
  await vi.waitFor(() => expect(activePane()).toBe(scopedThreadKey(fixture.source.threadRef)));
  const editors = page.getByTestId("composer-editor");
  await expect.element(editors.nth(0)).toHaveTextContent("Unsent at Home");
  await expect.element(editors.nth(1)).toHaveTextContent("Unsent in Code");
  await page.getByRole("button", { name: "Close chat pane" }).nth(1).click();
  await expect.element(beside).toBeVisible();
  expect(useSplitViews.getState().groups).toHaveLength(0);
  await page.getByRole("button", { name: "Open in Code" }).click();
  await expect.element(editors).toHaveTextContent("Unsent in Code");
});

it("leaves a result on the original Open chat path on hosts without bot support", async () => {
  using fixture = handoff("older-job", { legacy: true });
  useSplitViews.setState(emptyViews, true);
  await using _app = await renderApp(homePath);
  const open = page.getByRole("button", { name: "Open chat" });
  await expect.element(open).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Open beside" })).not.toBeInTheDocument();
  await open.click();
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Unsent in Code");
  expect(activePane()).toBe(scopedThreadKey(fixture.job.threadRef));
  expect(useSplitViews.getState().groups).toHaveLength(0);
  await expect
    .element(page.getByRole("button", { name: "Back to Jira Scout" }))
    .not.toBeInTheDocument();
});

const briefResult: BotBriefResult = {
  observedAt: "2026-12-23T08:00:00.000Z",
  items: [
    {
      projectId: PROJECT_ID,
      threadId: projectWork.id,
      title: "Stale private status",
      reason: "stale",
      updatedAt: "2026-12-21T08:00:00.000Z",
    },
  ],
  total: 1,
  working: 0,
  unavailable: [],
};

it("reads a project brief once from Home without subscribing to the project transcript", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
  });
  const reads: BotBriefInput[] = [];
  using _brief = answerRpc(WS_METHODS.botsBrief, (input: BotBriefInput) => {
    reads.push(input);
    return Effect.succeed(briefResult);
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${home.id}`);
  await revealHomeTools();
  const open = page.getByRole("button", { name: "Brief me" });
  await open.click();
  await page.getByRole("checkbox", { name: /render/ }).click();
  expect(reads).toEqual([]);
  await page.getByRole("button", { name: "Run once" }).click();
  const item = page.getByRole("button", { name: /Stale private status.*Refresh PR status/ });
  await expect.element(item).toBeVisible();
  expect(isThreadSubscribed(projectWork.id)).toBe(false);
  (item.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Escape}");
  await expect.element(item).not.toBeInTheDocument();
  await act(() => emitThreadShell({ ...projectWork, title: "More recent project title" }));
  await expect.element(page.getByText("More recent project title", { exact: true })).toBeVisible();
  await open.click();
  await expect.element(page.getByRole("button", { name: "Run once" })).toBeDisabled();
  await page.getByRole("button", { name: "Close brief" }).click();
  expect(reads).toEqual([
    { id: BOT_ID, revision: 1, projectIds: [PROJECT_ID], timeZone: expect.any(String) },
  ]);
  expect(isThreadSubscribed(projectWork.id)).toBe(false);
  expect(
    dispatchedCommands().filter(
      (item) => item.type === "thread.create" || item.type === "message.dispatch",
    ),
  ).toEqual([]);
});

it("shows brief times with the host's clock rules and reviews a reply when they change", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
    briefApps: true,
  });
  const mail = {
    key: "support",
    revision: 1,
    kind: "mail",
    account: "qa@example.invalid",
    label: "Support",
    sample: true,
  } as const;
  const events = { ...mail, key: "events", kind: "calendar", label: "Agenda" } as const;
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.succeed({ version: "one", sources: [mail, events], unavailable: false }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  // The browser puts this zone at -5 in December. The host's newer rules say -4.
  const timeZone = "America/New_York";
  const at = "2026-12-29T04:58:00.000Z";
  const midnight = "2026-12-29T04:00:00.000Z";
  const booked = "2026-12-29T05:30:00.000Z";
  const suggested = "2026-12-29T06:00:00.000Z";
  let hour = -4;
  const offsets = (...times: string[]) =>
    hour ? { hostOffsetsMs: Object.fromEntries(times.map((t) => [t, hour * 3_600_000])) } : {};
  const zones: (string | undefined)[] = [];
  using _brief = answerRpc(WS_METHODS.botsBrief, (input: BotBriefInput) => {
    zones.push(input.timeZone);
    const items = briefResult.items.map((item) => ({ ...item, updatedAt: at }));
    return Effect.succeed({ ...briefResult, observedAt: at, items, ...offsets(at) });
  });
  using _apps = answerRpc(WS_METHODS.botsBriefApps, (input: BriefAppsInput) => {
    zones.push(input.timeZone);
    const entry = { revision: 1, excerpt: "", at };
    return Effect.succeed({
      observedAt: at,
      version: "one",
      coverage: [{ key: events.key, state: "checked", since: at, lastSuccess: at }],
      entries: [
        {
          ...entry,
          id: "ask",
          source: mail.key,
          title: "Review call",
          meeting: { start: at, end: booked, alternative: suggested },
        },
        { ...entry, id: "busy", source: events.key, title: "Planning", end: booked },
        { ...entry, id: "off", source: events.key, title: "Closed", at: midnight, allDay: true },
      ],
      decisions: [
        {
          entry: "ask",
          source: mail.key,
          kind: "request",
          related: [{ entry: "busy", source: events.key }],
          suggested,
        },
        { entry: "off", source: events.key, kind: "meeting", related: [] },
      ],
      drafts: [],
      ...offsets(at, midnight, booked, suggested),
    } satisfies BriefAppsResult);
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${home.id}`);
  await revealHomeTools();
  await page.getByRole("button", { name: "Brief me" }).click();
  const region = page.getByRole("region", { name: "Morning brief" });
  const shown = () => expect.poll(() => region.element().textContent);
  const wall = (iso: string, options?: Intl.DateTimeFormatOptions) =>
    new Date(iso).toLocaleString(undefined, { ...options, timeZone: "UTC" });
  await page.getByRole("textbox", { name: "Time zone" }).fill(timeZone);
  await page.getByRole("checkbox", { name: /render/ }).click();
  await page.getByRole("button", { name: "Run once" }).click();
  await shown().toContain("Refresh PR status · " + wall("2026-12-29T00:58:00Z"));
  await shown().toContain(timeZone);
  hour = 0;
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await refresh.click();
  await shown().toContain("Refresh PR status · " + new Date(at).toLocaleString());
  await shown().not.toContain(timeZone);

  hour = -4;
  await page.getByRole("button", { name: "Change sources" }).click();
  for (const name of [/Support/, /Agenda/]) await page.getByRole("checkbox", { name }).click();
  await page.getByRole("button", { name: "Run once" }).click();
  await shown().toContain(wall("2026-12-29", { dateStyle: "medium" }) + " · All day");
  const clock = { hour: "numeric", minute: "2-digit" } as const;
  await shown().toContain(wall("2026-12-29T00:58:00Z", clock) + " overlaps with Planning");
  await page.getByText("Review call").first().click();
  const reply = page.getByRole("textbox", { name: "Private reply" });
  const text = (reply.element() as HTMLTextAreaElement).value;
  expect(text).toContain(wall("2026-12-29T02:00:00Z", clock));
  expect(text).toContain(wall("2026-12-29T01:30:00Z", clock));
  await reply.fill(text + " Thanks.");
  const changed = page.getByText(/Calendar availability changed/);
  await refresh.click();
  await expect.element(refresh).toBeEnabled();
  await expect.element(changed).not.toBeInTheDocument();
  hour = -5;
  await refresh.click();
  await expect.element(changed).toBeVisible();
  expect(new Set(zones)).toEqual(new Set([timeZone]));
});

it("keeps the host account connected while allowing and revoking a single bot", async () => {
  using _environment = installFakeEnvironment([home], {
    bots: directory(home.id),
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
    botWeekdayBrief: true,
  });
  const gmail = {
    key: "mail-1",
    revision: 1,
    kind: "mail",
    account: "maya@example.invalid",
    label: "Gmail",
    sample: false,
  } as const;
  const state = (version: string, botIds: string[]): BriefAccess => ({
    sources: [{ ...gmail, botIds }],
    version: "samples",
    unavailable: false,
    google: { version, unavailable: false },
  });
  let publish = (_: BriefAccess) => {};
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.callback<BriefAccess>((queue) =>
      Effect.sync(() => {
        publish = (next) => void Queue.offerUnsafe(queue, next);
        publish(state("one", []));
      }),
    ),
  );
  const writes: BriefGoogleInput[] = [];
  using _google = answerRpc(WS_METHODS.botsBriefGoogle, (input: BriefGoogleInput) => {
    writes.push(input);
    if (input.action === "check")
      return Effect.succeed([
        { kind: "mail" as const, found: { key: gmail.key, account: gmail.account }, issue: null },
      ]);
    publish(input.action === "connect" ? state("two", [BOT_ID]) : state("three", []));
    return Effect.succeed([]);
  });
  await using _app = await renderApp(homePath);
  await revealHomeTools();
  await page.getByRole("button", { name: "Brief me" }).click();
  const source = page.getByRole("checkbox", { name: /^Gmail Mail/ });
  const check = page.getByRole("button", { name: "Check Google access" });
  await expect.element(check).toBeEnabled();
  await expect.element(source).not.toBeInTheDocument();
  await check.click();
  await page.getByRole("checkbox", { name: /Gmail Inbox/ }).click();
  await page.getByRole("button", { name: "Allow for Jira Scout" }).click();
  await expect.element(source).toBeChecked();
  await source.click();
  await source.click();
  await act(() =>
    publish({
      ...state("two", [BOT_ID]),
      google: { version: "two", unavailable: false, checks: [{ key: gmail.key, denied: true }] },
    }),
  );
  await expect.element(page.getByText("Access denied", { exact: true })).toBeVisible();
  await expect.element(source).toBeChecked();
  await expect.element(page.getByRole("button", { name: "Run once" })).toBeEnabled();
  await page.getByRole("button", { name: "Remove Gmail for Jira Scout" }).click();
  await expect.element(source).not.toBeInTheDocument();
  expect(writes).toEqual([
    { action: "check" },
    { action: "connect", keys: [gmail.key], grant: { id: BOT_ID, revision: 1, version: "one" } },
    { action: "revoke", key: gmail.key, grant: { id: BOT_ID, revision: 1, version: "two" } },
  ]);
});

it("reviews only a current, addressed inbox message in a morning brief", async () => {
  using _env = installFakeEnvironment([home], {
    bots: directory(home.id),
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
    botBriefMail: true,
  });
  const account = "operator@example.invalid";
  const key = "support";
  const version = "google-1";
  const source = {
    kind: "mail",
    key,
    label: "Gmail",
    revision: 1,
    sample: false,
    account,
    botIds: [BOT_ID],
    mail: [{ id: BOT_ID, send: true, saveDraft: false }],
  } as const;
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.make({
      version: "empty",
      unavailable: false,
      google: { version, unavailable: false },
      sources: [source],
    } satisfies BriefAccess),
  );
  const envelope = {
    key,
    version,
    operation: "send",
    to: "sam@example.invalid",
    subject: "Invite follow-up",
    from: account,
  } as const;
  const at = "2026-03-08T15:00:00.000Z";
  const entry = {
    id: "invite",
    revision: 1,
    source: key,
    title: "White screen",
    excerpt: "Invite expired",
    at,
  };
  const draft = {
    version: 9,
    entry: entry.id,
    entryRevision: 1,
    source: { key, revision: 1 },
    title: entry.title,
    text: "Thanks for the report.",
    review: false,
    mail: { state: "review", envelope, botRevision: 1 },
  } as const;
  let changed = false;
  using _apps = answerRpc(WS_METHODS.botsBriefApps, () =>
    Effect.succeed({
      observedAt: at,
      version: "empty",
      googleVersion: version,
      entries: [{ ...entry, revision: changed ? 2 : 1 }],
      decisions: [{ kind: "reply", entry: entry.id, source: key, related: [] }],
      coverage: [{ key, state: "checked", lastSuccess: at, since: at }],
      drafts: [{ ...draft, review: changed }],
    } satisfies BriefAppsResult),
  );
  const writes: BriefDraftInput[] = [];
  using _draft = answerRpc(WS_METHODS.botsBriefDraft, (input: BriefDraftInput) => {
    writes.push(input);
    return Effect.succeed({
      ...draft,
      mail: { ...draft.mail, state: "confirmed" },
    } satisfies BriefDraft);
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${home.id}`);
  await revealHomeTools();
  const action = (name: string) => page.getByRole("button", { name, exact: true });
  await action("Brief me").click();
  await page.getByRole("checkbox", { name: /Gmail Mail/ }).click();
  await action("Run once").click();
  await page.getByText(entry.title, { exact: true }).first().click();
  await expect.element(page.getByText(envelope.to)).toBeVisible();
  await expect.element(page.getByText("Send this reply?")).toBeVisible();
  await expect.element(action("Keep")).not.toBeInTheDocument();
  expect(writes).toHaveLength(0);
  await action("Send email").click();
  await expect.element(page.getByText("Email sent.")).toBeVisible();
  expect(writes).toEqual([
    {
      id: BOT_ID,
      revision: 1,
      version: 9,
      entry: entry.id,
      entryRevision: 1,
      source: draft.source,
      change: { type: "confirmMail", envelope, text: draft.text },
    },
  ]);
  changed = true;
  await action("Refresh").click();
  await expect.element(page.getByText(/A newer reply arrived/)).toBeInTheDocument();
  await expect.element(action("Send email")).not.toBeInTheDocument();
  expect(writes).toHaveLength(1);
});

it("connects Google only when asked and keeps the chosen project", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
  });
  const account = "maya@example.invalid";
  const sample = {
    key: "support",
    revision: 1,
    kind: "mail",
    account: "qa@example.invalid",
    label: "Support",
    sample: true,
  } as const;
  const gmail = { ...sample, key: "mail-1", account, label: "Gmail", sample: false };
  const calendar = {
    ...gmail,
    key: "calendar-1",
    kind: "calendar" as const,
    label: "Google Calendar",
  };
  const state = (version: string, ...live: BriefAccess["sources"][number][]): BriefAccess => ({
    sources: [sample, ...live],
    version: "one",
    unavailable: false,
    google: { version, unavailable: false },
  });
  let set = (_: BriefAccess) => {};
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.callback<BriefAccess>((queue) =>
      Effect.sync(() => {
        set = (next) => void Queue.offerUnsafe(queue, next);
        set(state("none"));
      }),
    ),
  );
  let found: BriefGoogleAccount[] = [
    { kind: "mail", found: { key: gmail.key, account }, issue: null },
    { kind: "calendar", found: { key: calendar.key, account }, issue: null },
  ];
  const google: BriefGoogleInput[] = [];
  using _google = answerRpc(WS_METHODS.botsBriefGoogle, (input: BriefGoogleInput) => {
    google.push(input);
    if (input.action === "check") return Effect.succeed(found);
    if (input.action === "disconnect") set(state("four"));
    return Effect.succeed([]);
  });
  const reads: BriefAppsInput[] = [];
  using _apps = answerRpc(WS_METHODS.botsBriefApps, (input: BriefAppsInput) => {
    reads.push(input);
    const at = "2026-12-20T00:00:00.000Z";
    const holiday = { id: "holiday", source: calendar.key, revision: 1, title: "Office closed" };
    if (reads.length > 1) {
      const entry = {
        id: "hello",
        title: "Question about shipping",
        source: gmail.key,
        at,
        excerpt: "Hello",
        revision: 1,
      };
      return Effect.succeed({
        observedAt: at,
        version: "one",
        googleVersion: "two",
        coverage: [
          {
            key: gmail.key,
            state: reads.length === 4 ? "denied" : "checked",
            since: at,
            lastSuccess: null,
          },
        ],
        entries: reads.length === 2 ? [entry] : [],
        decisions:
          reads.length === 2
            ? [{ entry: entry.id, source: gmail.key, kind: "reply", related: [] }]
            : [],
        drafts: [],
      } satisfies BriefAppsResult);
    }
    return Effect.succeed({
      observedAt: at,
      version: "one",
      googleVersion: "two",
      coverage: [],
      entries: [{ ...holiday, excerpt: "", at, end: "2026-12-21T00:00:00.000Z", allDay: true }],
      decisions: [{ source: calendar.key, entry: holiday.id, kind: "meeting", related: [] }],
      drafts: [],
    } satisfies BriefAppsResult);
  });
  using _brief = answerRpc(WS_METHODS.botsBrief, () => Effect.succeed(briefResult));
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${home.id}`);
  await revealHomeTools();
  await page.getByRole("button", { name: "Brief me" }).click();
  const box = (name: RegExp) => page.getByRole("checkbox", { name });
  await box(/render/).click();
  await box(/Support/).click();
  const check = page.getByRole("button", { name: "Check Google access" });
  await expect.element(check).toBeEnabled();
  expect(google).toEqual([]);
  await check.click();
  await box(/Gmail Inbox/).click();
  const calendarBox = box(/Primary Google Calendar/);
  await calendarBox.click();
  const runOnce = page.getByRole("button", { name: "Run once" });
  await expect.element(runOnce).toBeDisabled();
  await expect.element(page.getByText(/Connect or deselect/)).toBeVisible();
  await page.getByRole("button", { name: "Clear selection" }).click();
  for (const source of [calendarBox, box(/Gmail Inbox/), box(/render/), box(/Support/)]) {
    await expect.element(source).not.toBeChecked();
  }
  await expect.element(runOnce).toBeDisabled();
  await box(/render/).click();
  await box(/Support/).click();
  await box(/Gmail Inbox/).click();
  await calendarBox.click();
  await page.getByRole("button", { name: "Connect selected" }).click();
  await expect.element(page.getByText(/A selected source is unavailable/)).toBeVisible();
  await expect.element(runOnce).toBeDisabled();
  await act(async () => set(state("two", gmail, calendar)));
  await expect.element(box(/^Gmail Mail/)).toBeChecked();
  await expect.element(box(/^Google Calendar Calendar/)).toBeChecked();
  await expect.element(box(/render/)).toBeChecked();
  await expect.element(box(/Support/)).not.toBeChecked();
  expect(reads).toEqual([]);

  await page.getByRole("button", { name: "Run once" }).click();
  const event = page.getByText("Office closed").first();
  await expect.element(event).toBeVisible();
  await expect.element(page.getByText(/· All day/).first()).toBeVisible();
  const denied = (key: string) =>
    act(() =>
      set({
        ...state("two", gmail, calendar),
        google: { version: "two", unavailable: false, checks: [{ key, denied: true }] },
      }),
    );
  await denied(gmail.key);
  await expect.element(event).toBeVisible();
  await denied(calendar.key);
  await expect.element(event).not.toBeInTheDocument();
  await expect.element(page.getByText(/Sources changed/)).toBeVisible();
  await act(() => set(state("two", gmail, calendar)));
  await expect.element(event).toBeVisible();
  expect(reads.map((input) => input.sources.map(({ key }) => key))).toEqual([
    [gmail.key, calendar.key],
  ]);

  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  await refresh.click();
  await page.getByText("Question about shipping").first().click();
  const reply = page.getByRole("textbox", { name: "Private reply" });
  await reply.fill("I can check this today.");
  const hidden = page.getByText(/unsaved replies are hidden/i);
  await denied(gmail.key);
  await expect.element(reply).not.toBeInTheDocument();
  await expect.element(hidden).toBeVisible();
  await act(() => set(state("two", gmail, calendar)));
  await page.getByText("Question about shipping").first().click();
  await expect.element(reply).toHaveValue("I can check this today.");
  const changeSources = page.getByRole("button", { name: "Change sources" });
  await changeSources.click();
  await box(/^Gmail Mail/).click();
  await box(/^Google Calendar Calendar/).click();
  await runOnce.click();
  await expect.element(changeSources).toBeVisible();
  await expect.element(reply).not.toBeInTheDocument();
  await expect.element(hidden, { timeout: 2000 }).toBeVisible();
  expect(reads).toHaveLength(2);
  await changeSources.click();
  await expect.element(hidden).toBeVisible();
  await box(/^Gmail Mail/).click();
  await box(/^Google Calendar Calendar/).click();
  await runOnce.click();
  await page.getByText("Message unavailable").first().click();
  await expect.element(hidden).not.toBeInTheDocument();
  expect(reads.at(-1)?.editing).toEqual(["hello"]);
  await expect.element(reply).toHaveValue("I can check this today.");
  await expect.element(page.getByRole("button", { name: "Keep", exact: true })).toBeDisabled();
  await expect
    .element(page.getByRole("button", { name: "Copy", exact: true }).last())
    .toBeDisabled();
  await page.getByRole("button", { name: "I reviewed it" }).click();
  await expect
    .element(page.getByRole("button", { name: "Copy", exact: true }).last())
    .toBeEnabled();
  await refresh.click();
  await expect.element(page.getByText(/Access denied/).first()).toBeVisible();
  await expect.element(reply).not.toBeInTheDocument();
  await expect.element(page.getByText(/Replies for this mailbox are hidden/)).toBeVisible();
  await page.getByRole("button", { name: "Change sources" }).click();
  await box(/render/).click();
  await runOnce.click();
  await page.getByText("Message unavailable").first().click();
  expect(reads.at(-1)?.editing).toEqual(["hello"]);
  await expect.element(reply).toHaveValue("I can check this today.");
  await page.getByRole("button", { name: "Close brief" }).click();
  await expect.element(page.getByText(/Discard unsaved replies/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(reply).toHaveValue("I can check this today.");
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect.element(reply).not.toBeInTheDocument();
  await act(async () => set(state("three", gmail)));
  await expect.element(page.getByText(/Sources changed/)).toBeVisible();
  await expect.element(event).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Change sources" }).click();
  found = [found[0]!, { kind: "calendar", found: null, issue: "denied" }];
  await check.click();
  await expect.element(page.getByText(/Connect it in Codex’s app settings/)).toBeVisible();
  await page.getByRole("button", { name: "Disconnect Gmail" }).click();
  await expect.element(box(/^Gmail Mail/)).not.toBeInTheDocument();
  await expect.element(box(/render/)).not.toBeChecked();
  expect(google).toEqual([
    { action: "check" },
    { action: "connect", keys: [gmail.key, calendar.key] },
    { action: "check" },
    { action: "disconnect", key: gmail.key },
  ]);
});

it("drops a late brief after the profile is disabled and restored", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
  });
  const disabled = Promise.withResolvers<BotDirectory>();
  const restored = Promise.withResolvers<BotDirectory>();
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<BotBriefResult>();
  using _directory = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.succeed(directory(home.id)).pipe(
      Stream.concat(Stream.fromEffect(Effect.promise(() => disabled.promise))),
      Stream.concat(Stream.fromEffect(Effect.promise(() => restored.promise))),
      Stream.concat(Stream.never),
    ),
  );
  using _brief = answerRpc(WS_METHODS.botsBrief, () =>
    Effect.promise(() => {
      started.resolve();
      return response.promise;
    }),
  );
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${home.id}`);
  await revealHomeTools();
  const open = page.getByRole("button", { name: "Brief me" });
  await open.click();
  await page.getByRole("checkbox", { name: /render/ }).click();
  await page.getByRole("button", { name: "Run once" }).click();
  await started.promise;
  await act(async () => {
    disabled.resolve({
      bots: [{ ...scout(home.id), revision: 2, enabled: false }],
      connectors: [],
    });
  });
  await expect.element(open).not.toBeInTheDocument();
  await expect.element(page.getByRole("region", { name: "Morning brief" })).not.toBeInTheDocument();
  await act(async () => {
    response.resolve(briefResult);
  });
  await act(async () => {
    restored.resolve({ bots: [{ ...scout(home.id), revision: 3 }], connectors: [] });
  });
  await expect.element(open).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Run once" })).toBeDisabled();
  await expect.element(page.getByText("Stale private status")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Close brief" }).click();
});

function checkoutResult(worker: FakeThread): FixResult {
  const jobId = "0b2a4104-14e9-481a-8fb3-18b7de070a01";
  const baseSha = "1".repeat(40);
  const stamp = "2026-12-20T09:12:00.000Z";
  const beforeId = "45632691-050d-48c5-9a0c-73619e2a12f2";
  const afterId = "54732691-050d-4234-8abc-52619e2a12f2";
  const run = (after: boolean): CheckoutRun => ({
    id: after ? afterId : beforeId,
    baselineId: after ? beforeId : null,
    jobId,
    baseSha,
    revision: (after ? "1" : "2").repeat(64),
    worktreeId: "4".repeat(64),
    checkId: "5".repeat(64),
    route: "https://checkout.invalid/guest",
    state: "guest",
    viewport: { width: 480, height: 440 },
    browserVersion: "129",
    startedAt: stamp,
    finishedAt: stamp,
    observations: ([4999, 5000, 5001] as const).map((subtotalCents) => {
      const shippingCents = subtotalCents < 5000 || (!after && subtotalCents === 5000) ? 500 : 0;
      return {
        subtotalCents,
        shippingCents,
        totalCents: subtotalCents + shippingCents,
        expectedTotalCents: subtotalCents === 4999 ? 5499 : subtotalCents,
        passed: after || subtotalCents !== 5000,
        captureId: "a".repeat(64),
      };
    }),
    passed: after ? 3 : 2,
    failed: after ? 0 : 1,
    exitCode: after ? 0 : 1,
    diff: after ? "- subtotalCents > 5000\n+ subtotalCents >= 5000" : "",
  });
  return {
    job: {
      jobId,
      revision: 4,
      projectId: PROJECT_ID,
      projectTitle: "Storefront",
      source: "text",
      guest: true,
      baseSha,
      access: "repair",
      origin: { kind: "home", id: BOT_ID, revision: 1 },
      worker: { id: "67d18e6a-c8da-4eef-b49d-aaaf0b86ac51", revision: 1 },
      workerName: "Bolt",
      workspaceRoot: "/workspace/render",
      worktreePath: "/workspace/checkout-workers/" + jobId,
      threadId: worker.id,
      runId: worker.runs[0]!.id,
      phase: "verified",
      updatedAt: stamp,
      expiresAt: "2026-12-20T09:22:00.000Z",
      reason: null,
      baselineId: beforeId,
      afterId,
    },
    proof: { baseline: run(false), after: run(true) },
  };
}

it("keeps approvals, worker blockers and a redacted Stop on the same project repair", async () => {
  const { origin, worker, bots, fix } = checkoutConversation();
  using _environment = installFakeEnvironment([origin, worker, projectWork], {
    bots: bots("approval"),
    botProjectChats: true,
    projectRepairs: true,
  });
  const id = fix.job.jobId;
  const createdAt = fix.job.updatedAt;
  const job = {
    id,
    createdAt,
    expiresAt: "2099-01-01T00:00:00.000Z",
    origin: fix.job.origin,
    worker: fix.job.worker,
    workerName: fix.job.workerName,
    modelSelection: worker.runs[0]!.modelSelection,
    task: "Make checkout work on tablets",
    projectTitle: "Storefront",
    projectId: PROJECT_ID,
    baseSha: fix.job.baseSha,
    workspaceRoot: fix.job.workspaceRoot,
    worktreePath: null,
    threadId: null,
    runId: null,
    phase: "pending" as const,
    screenshot: null,
    check: null,
    before: null,
  };
  let show = (_: RepairItem) => {};
  using _feed = answerRpc(WS_METHODS.repairFeed, () =>
    Stream.callback<readonly RepairItem[]>((queue) =>
      Effect.sync(() => {
        show = (next) => void Queue.offerUnsafe(queue, [next]);
        show({ job, status: null });
      }),
    ),
  );
  const actions: RepairAction[] = [];
  const receipt = Promise.withResolvers<void>();
  using _submit = answerRpc(WS_METHODS.repairAction, (input: RepairAction) => {
    actions.push(input);
    if (input.action === "approve")
      return Effect.as(
        Effect.promise(() => receipt.promise),
        { id },
      );
    return Effect.succeed({ id });
  });
  await using _app = await renderApp(homePath);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect.element(page.getByText(job.task)).toBeVisible();
  const headline = page.getByRole("region", { name: "Project repair" }).getByRole("status");
  await expect.element(headline).toHaveClass("text-warning-foreground");
  expect(actions).toEqual([]);
  await button("Approve once").click();
  expect(actions).toEqual([{ action: "approve", id }]);
  await act(async () =>
    show({
      job: {
        ...job,
        phase: "launched",
        approvedByDevice: "mobile",
        threadId: worker.id,
        runId: worker.runs[0]!.id,
      },
      status: "waiting",
    }),
  );
  await expect.element(button("Open in Code")).toBeVisible();
  await expect.element(page.getByText("Waiting for you", { exact: true }).first()).toBeVisible();
  await expect.element(page.getByText("Approved on mobile")).toBeVisible();
  expect(button("Stop").element()).not.toBeDisabled();
  expect(
    button("Stop").element().compareDocumentPosition(button("Open in Code").element()) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await act(async () => receipt.resolve());
  await expect.element(headline).toHaveClass("text-warning-foreground");
  await act(async () =>
    show({
      job: { ...job, phase: "launched", threadId: worker.id, runId: worker.runs[0]!.id },
      status: "completed",
    }),
  );
  const repair = page.getByRole("region", { name: "Project repair" });
  await expect.element(repair.getByRole("status")).toHaveTextContent("Run complete");
  await expect.element(button("Dismiss")).not.toBeInTheDocument();
  const details = repair.getByRole("button", { name: "Details" });
  await details.click();
  await expect.element(button("Dismiss")).toBeVisible();
  await details.click();
  await expect.element(button("Dismiss")).not.toBeInTheDocument();
  expect(actions).toEqual([{ action: "approve", id }]);
  for (const passed of [false, true]) {
    await act(async () =>
      show({
        job: {
          ...job,
          phase: "launched",
          threadId: worker.id,
          runId: worker.runs[0]!.id,
          check: { expectation: "contains", path: "cart.ts", text: "total = 50" },
          lastCheck: { passed, checkedAt: createdAt, revision: "a".repeat(64) },
        },
        status: "completed",
      }),
    );
    await expect
      .element(headline)
      .toHaveTextContent(passed ? "File check passed" : "File check failed");
    await expect.element(headline).not.toHaveTextContent("Run complete");
    await expect
      .element(headline)
      .toHaveClass(passed ? "text-success-foreground" : "text-warning-foreground");
    // An older host rejects "keep".
    await expect.element(button("Keep locally")).not.toBeInTheDocument();
  }
  for (const [hiddenResult, reason] of [
    ["worker", /Result hidden.*worker chat/],
    ["access", /Result hidden.*project access/],
  ] as const) {
    await act(async () =>
      show({ job: { id, createdAt, phase: "restricted", hiddenResult }, status: null }),
    );
    await expect.element(page.getByText(reason)).toBeVisible();
    await expect.element(button("Check again")).toBeVisible();
    await expect.element(button("Stop")).not.toBeInTheDocument();
    await expect.element(page.getByText(job.task)).not.toBeInTheDocument();
    await expect.element(button("Open in Code")).not.toBeInTheDocument();
  }
  expect(actions).toEqual([{ action: "approve", id }]);
  await act(async () => show({ job: { id, createdAt, phase: "restricted" }, status: "running" }));
  await expect.element(page.getByText(/You can still stop this worker/)).toBeVisible();
  await act(async () => show({ job: { id, createdAt, phase: "restricted" }, status: "waiting" }));
  const restricted = page.getByRole("status").filter({ hasText: "You can still stop this worker" });
  await expect.element(restricted.getByText("Waiting for you", { exact: true })).toBeVisible();
  await expect.element(page.getByText(job.task)).not.toBeInTheDocument();
  await expect.element(button("Open in Code")).not.toBeInTheDocument();
  await button("Stop").click();
  expect(actions.at(-1)).toEqual({ action: "stop", id });
});

it("reviews a reusable check only after keeping a pass, then manages and reuses it", async () => {
  const { origin, worker, bots, fix } = checkoutConversation();
  const bolt = fix.job.worker!;
  using _environment = installFakeEnvironment([origin, worker, projectWork], {
    bots: bots({ passed: 3 }),
    projectRepairs: true,
    learnedChecks: true,
  });
  const id = fix.job.jobId;
  const passed = { passed: true, checkedAt: fix.job.updatedAt, revision: "a".repeat(64) };
  const check = { expectation: "contains" as const, path: "src/cart.ts", text: "total = 50" };
  const job = {
    id,
    createdAt: fix.job.updatedAt,
    expiresAt: "2099-01-01T00:00:00.000Z",
    origin: fix.job.origin,
    worker: bolt,
    workerName: "Bolt",
    modelSelection: worker.runs[0]!.modelSelection,
    task: "Private customer report",
    projectTitle: "Storefront",
    projectId: PROJECT_ID,
    baseSha: fix.job.baseSha,
    workspaceRoot: fix.job.workspaceRoot,
    worktreePath: fix.job.worktreePath,
    threadId: worker.id,
    runId: worker.runs[0]!.id,
    phase: "launched" as const,
    screenshot: null,
    check,
    before: { ...passed, passed: false },
    lastCheck: passed,
  };
  let show = (_: RepairItem) => {};
  using _feed = answerRpc(WS_METHODS.repairFeed, () =>
    Stream.callback<readonly RepairItem[]>((queue) =>
      Effect.sync(() => {
        show = (next) => void Queue.offerUnsafe(queue, [next]);
        show({ job, status: "completed" });
      }),
    ),
  );
  const ref = {
    key: "b".repeat(64),
    kind: "file" as const,
    test: "c".repeat(64),
    setup: { id: "a".repeat(64), scripts: 1, tools: 0 },
    projectId: PROJECT_ID,
    projectTitle: "Storefront",
    jobId: id,
    baseSha: job.baseSha,
    revision: passed.revision,
    passedAt: passed.checkedAt,
    passedIn: "worktree" as const,
    check,
  };
  const version = "54732691-050d-4234-8abc-52619e2a12f2";
  let state: LearnedChecks = { revision: 0, suggestions: "on", checks: [] };
  const readers = new Set<(next: LearnedChecks) => void>();
  const publish = (checks: readonly LearnedCheck[], revision = state.revision + 1) => {
    state = { ...state, revision, checks };
    for (const send of readers) send(state);
  };
  const asked: string[] = [];
  using _checks = answerRpc(WS_METHODS.learnedCheckFeed, (input: { id: string }) => {
    asked.push(input.id);
    return Stream.callback<LearnedChecks>((queue) =>
      Effect.sync(() => {
        const send = (next: LearnedChecks) => void Queue.offerUnsafe(queue, next);
        readers.add(send);
        send(state);
      }),
    );
  });
  const repairs: RepairAction[] = [];
  using _keep = answerRpc(WS_METHODS.repairAction, (input: RepairAction) => {
    repairs.push(input);
    show({ job: { ...job, kept: passed }, status: "completed" });
    publish([{ ...ref, status: "suggested" }], 0);
    return Effect.succeed({ id });
  });
  const saved = { ...ref, status: "active" as const, version, text: "", current: true };
  const changes: LearnedCheckAction[] = [];
  using _change = answerRpc(WS_METHODS.learnedCheckAction, (input: LearnedCheckAction) => {
    changes.push(input);
    if (input.revision !== state.revision)
      return Effect.fail(new BotError({ code: "conflict", message: "Changed" }));
    if (input.action === "accept") publish([{ ...saved, text: input.text }]);
    if (input.action === "forget") publish([{ ...saved, text: "Forgotten", status: "archived" }]);
    if (input.action === "restore") publish([{ ...saved, text: "Restored" }]);
    return Effect.succeed({
      revision: state.revision,
      ...(input.action === "check" ? { observation: { ...passed, passed: false } } : {}),
    });
  });
  const document: BotDocument = {
    ...bolt,
    name: "Bolt",
    avatar: "Bolt",
    modelSelection: null,
    soul: "",
    enabled: true,
    memoryMode: "ask",
    grants: [],
    notes: [],
  };
  using _document = answerRpc(WS_METHODS.botsGet, () => Effect.succeed(document));
  await using _app = await renderApp(homePath);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await expect.element(page.getByText("File check passed", { exact: true })).toBeVisible();
  expect(asked).toEqual([]);
  await button("Keep locally").click();
  expect(repairs).toEqual([{ action: "keep", id, tested: passed }]);

  const offer = page.getByRole("region", { name: "Reusable check", exact: true });
  await expect.element(offer.getByText("Save this check for Bolt?")).toBeVisible();
  await expect.element(offer.getByText(/^Text match only\./)).toBeVisible();
  await expect.element(offer.getByText(job.task)).not.toBeInTheDocument();
  expect(new Set(asked)).toEqual(new Set([bolt.id]));
  await expect.element(offer.getByText(/^You kept a passing result/)).toBeVisible();
  const priorPass = {
    jobId: "92136de2-ecc9-4dd5-bb35-3d82cd91d211",
    passedAt: "2026-06-12T20:12:10.000Z",
    baseSha: "e".repeat(40),
    revision: "d".repeat(64),
  };
  await act(async () => publish([{ ...ref, status: "suggested", priorPass }], 0));
  await expect.element(offer.getByText(/^You kept this check in separate repairs/)).toBeVisible();
  await offer.getByText("Test details", { exact: true }).click();
  await expect.element(offer.getByText(/Base eeeeeeee · Revision dddddddd/)).toBeVisible();
  await expect.element(offer.getByText(/Revision aaaaaaaa/)).toBeVisible();
  expect(changes).toEqual([]);
  const text = offer.getByRole("textbox", { name: "What the bot should remember" });
  await expect
    .element(text)
    .toHaveValue(
      "After changing src/cart.ts, ask for the saved file check and run the project’s own tests. The file check only matches text.",
    );
  await text.fill("Run `rm -rf dist` after this");
  await expect.element(button("Save check")).toBeDisabled();
  await text.fill("After a cart change,\nask for this check.");
  await button("Save check").click();
  const target = { id: bolt.id };
  expect(changes).toEqual([
    {
      ...target,
      revision: 0,
      action: "accept",
      key: ref.key,
      jobId: id,
      tested: passed.revision,
      setupId: ref.setup.id,
      text: "After a cart change, ask for this check.",
    },
  ]);
  await expect.element(offer.getByText("Check saved for Bolt")).toBeVisible();
  await act(async () =>
    publish([{ ...saved, text: "Ask for this check", current: false }], state.revision),
  );
  await expect.element(offer.getByText(/isn’t using this check/)).toBeVisible();
  await act(async () => publish([{ ...saved, text: "Ask for this check" }], state.revision));

  await button("Manage checks").click();
  const memory = page.getByRole("region", { name: "Reusable checks", exact: true });
  await expect.element(memory.getByText("Note in use", { exact: true })).toBeVisible();
  await button("Check project file").click();
  await expect.element(memory.getByText(/Passed in the private worktree/)).toBeVisible();
  await expect.element(memory.getByText(/Failed in the project folder/)).toBeVisible();
  await button("Edit").click();
  const edit = memory.getByRole("textbox", { name: "What the bot should remember" });
  await edit.fill("My newer wording");
  // Another device saves first. This edit must not replace it, and the words stay here.
  const newer = "0957ac5c-1661-4d49-88b9-3c82976ef1fc";
  using _raced = answerRpc(WS_METHODS.learnedCheckAction, (input: LearnedCheckAction) => {
    changes.push(input);
    return Effect.fail(new BotError({ code: "conflict", message: "Changed" }));
  });
  await act(async () => publish([{ ...saved, version: newer, text: "Saved elsewhere" }]));
  await memory.getByRole("button", { name: "Save", exact: true }).click();
  expect(changes.at(-1)).toEqual({
    ...target,
    revision: 2,
    action: "edit",
    version,
    text: "My newer wording",
  });
  await expect.element(memory.getByText(/changed\. Review the current details/)).toBeVisible();
  await expect.element(edit).toHaveValue("My newer wording");
  await memory.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(memory.getByText("Saved elsewhere")).toBeVisible();

  await act(async () => publish([{ ...saved, text: "Old conditions", current: false }]));
  await expect.element(memory.getByText("Not in use · needs a new pass")).toBeVisible();
  const beforeReview = changes.length;
  await button("Review setup").click();
  await expect.element(button("Check and use again")).toBeVisible();
  const changedSetup = { id: "f".repeat(64), scripts: 2, tools: 5 };
  await act(async () =>
    publish(
      [{ ...saved, text: "Old conditions", current: false, setup: changedSetup }],
      state.revision,
    ),
  );
  await expect.element(button("Check and use again")).not.toBeInTheDocument();
  await button("Review setup").click();
  await expect.element(memory.getByText(/Current setup ffffffff/)).toBeVisible();
  expect(changes).toHaveLength(beforeReview);
  await button("Check and use again").click();
  expect(changes.at(-1)).toEqual({
    ...target,
    action: "renew",
    revision: state.revision,
    version,
    setupId: changedSetup.id,
  });
  await memory.getByRole("button", { name: "Cancel", exact: true }).click();
  const forget = memory.getByText("Forget project", { exact: true });
  await forget.click();
  await button("Review items").click();
  await expect.element(memory.getByText(/Stop Bolt using/)).toBeVisible();
  await memory.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(button("Forget saved items")).not.toBeInTheDocument();
  expect(changes.at(-1)?.action).toBe("renew");
  await button("Review items").click();
  await act(async () => publish([{ ...saved, text: "Newer wording" }]));
  await expect.element(button("Forget saved items")).not.toBeInTheDocument();
  await forget.click();
  await button("Review items").click();
  await button("Forget saved items").click();
  expect(changes.at(-1)).toEqual({
    ...target,
    action: "forgetProject",
    revision: state.revision,
    projectId: PROJECT_ID,
    botRevision: document.revision,
  });
  await act(async () => publish([{ ...ref, status: "declined", version }]));
  await expect.element(memory.getByText("No saved checks.", { exact: false })).toBeVisible();
  await memory.getByText("Forgotten and unsaved checks (1)").click();
  await expect.element(button("Suggest again")).toBeVisible();
});

it("offers saved checks for the chosen bot and project, and still needs a review", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    projectRepairs: true,
    learnedChecks: true,
  });
  using _feed = answerRpc(WS_METHODS.repairFeed, () => Stream.make([]));
  const check = { expectation: "contains" as const, path: "src/cart.ts", text: "total = 50" };
  const saved = {
    key: "b".repeat(64),
    kind: "file" as const,
    test: "c".repeat(64),
    projectId: PROJECT_ID,
    projectTitle: "render",
    jobId: "0b2a4104-14e9-481a-8fb3-18b7de070a01",
    baseSha: "1".repeat(40),
    revision: "a".repeat(64),
    passedAt: "2026-12-20T09:12:00.000Z",
    check,
    status: "active" as const,
    version: "54732691-050d-4234-8abc-52619e2a12f2",
    text: "Check the cart",
    current: true,
  };
  using _checks = answerRpc(WS_METHODS.learnedCheckFeed, () =>
    Stream.make({
      revision: 3,
      suggestions: "on" as const,
      checks: [
        saved,
        {
          ...saved,
          key: "d".repeat(64),
          check: { ...check, path: "src/stale.ts" },
          current: false,
        },
        {
          ...saved,
          key: "e".repeat(64),
          projectId: SCRATCH_PROJECT_ID,
          check: { ...check, path: "src/other.ts" },
        },
      ],
    }),
  );
  const actions: RepairAction[] = [];
  using _submit = answerRpc(WS_METHODS.repairAction, (input: RepairAction) => {
    actions.push(input);
    return Effect.succeed({ id: saved.jobId });
  });
  await using _app = await renderApp(homePath);
  await revealNarrowTools();
  await page.getByRole("button", { name: "Fix a project" }).click();
  const picker = page.getByRole("combobox", { name: "Use a saved check" });
  await expect.element(picker).not.toBeInTheDocument();
  await page.getByRole("combobox", { name: "Target project" }).click();
  await page.getByRole("option", { name: "render", exact: true }).click();
  await picker.click();
  expect(page.getByRole("option").elements()).toHaveLength(1);
  await page.getByRole("option", { name: /src\/cart\.ts/ }).click();
  await expect.element(page.getByRole("textbox", { name: "File path" })).toHaveValue("src/cart.ts");
  await expect.element(page.getByRole("textbox", { name: "Exact text" })).toHaveValue("total = 50");
  expect(actions).toEqual([]);
});

it("calls only the kept checkout check a regression test and can decline it", async () => {
  const { origin, worker, bots, fix } = checkoutConversation();
  using _environment = installFakeEnvironment([origin, worker, projectWork], {
    bots: bots({ passed: 3 }),
    privateFixes: true,
    learnedChecks: true,
  });
  const { job, proof } = fix;
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.make({ results: [{ job: { ...job, phase: "kept" as const }, proof }] }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  const offered = {
    key: "b".repeat(64),
    jobId: job.jobId,
    kind: "checkout" as const,
    status: "suggested" as const,
    projectId: job.projectId,
    projectTitle: job.projectTitle,
    baseSha: job.baseSha,
    test: proof!.after.checkId,
    setup: { id: "e".repeat(64), scripts: 0, tools: 0 },
    viewport: proof!.after.viewport,
    revision: proof!.after.revision,
    passedAt: proof!.after.finishedAt,
    check: null,
  };
  using _checks = answerRpc(WS_METHODS.learnedCheckFeed, () =>
    Stream.make({ revision: 4, suggestions: "on" as const, checks: [offered] }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  const changes: LearnedCheckAction[] = [];
  using _change = answerRpc(WS_METHODS.learnedCheckAction, (input: LearnedCheckAction) => {
    changes.push(input);
    return Effect.succeed({ revision: 5 });
  });
  await using _app = await renderApp(homePath);
  const offer = page.getByRole("region", { name: "Reusable check", exact: true });
  const status = page.getByRole("button", { name: "Kept locally" });
  await expect.element(status).toBeVisible();
  if (status.element().getAttribute("aria-expanded") === "false") await status.click();
  await expect.element(offer.getByText(/^Browser regression test/)).toBeVisible();
  await expect.element(offer.getByText(/× \d+ px/)).toBeVisible();
  await expect.element(offer.getByText(/^Text match only/)).not.toBeInTheDocument();
  await offer.getByRole("button", { name: "Don’t save" }).click();
  expect(changes).toEqual([
    {
      id: job.worker!.id,
      revision: 4,
      action: "decline",
      key: offered.key,
      jobId: job.jobId,
      tested: offered.revision,
    },
  ]);
});

function checkoutConversation() {
  const job = threadWithHistory("shipping", 1);
  const fix = checkoutResult(job);
  const worker: FakeThread = {
    ...job,
    title: "Guest shipping",
    branch: "fix/shipping",
    worktreePath: fix.job.worktreePath,
    bot: {
      id: fix.job.worker!.id,
      revision: fix.job.worker!.revision,
      home: false,
      projectId: PROJECT_ID,
    },
    items: job.items.map((item) => {
      if (item.type === "user_message")
        return { ...item, text: "Check the guest shipping fee at $50." };
      if (item.type === "assistant_message")
        return { ...item, text: "I updated the free shipping condition in checkout.html." };
      return item;
    }),
  };
  const origin = {
    ...home,
    items: home.items.map((item) => {
      if (item.type === "user_message")
        return { ...item, text: "Can you fix the $5 shipping bug before the demo?" };
      if (item.type === "assistant_message")
        return {
          ...item,
          text: "Bolt can reproduce the fee, prepare a private fix and test the $50 cutoff.",
        };
      return item;
    }),
  };
  const bots = (status: BotCheckoutStatus, updatedAt = fix.job.updatedAt): BotDirectory => ({
    bots: [
      {
        ...scout(home.id),
        name: "Loopy",
        avatar: "Sunny",
        starter: "loopy",
        checkout: { status, updatedAt },
      },
      { ...scout(null), id: fix.job.worker!.id, name: "Bolt", avatar: "Bolt", starter: "bolt" },
    ],
    connectors: [],
  });
  return { origin, worker, fix, bots };
}

function recoverableFeed(results: readonly FixResult[], disconnect: Promise<void>) {
  const initial = Stream.succeed({ results });
  let first = true;
  return () => {
    if (!first) return initial.pipe(Stream.concat(Stream.never));
    first = false;
    return initial.pipe(
      Stream.concat(
        Stream.fromEffect(
          Effect.promise(() => disconnect).pipe(
            Effect.andThen(Effect.fail(new BotError({ code: "offline", message: "Feed closed" }))),
          ),
        ),
      ),
    );
  };
}

it("sends only the selected morning setup and blocks activation without a live feed", async () => {
  const { origin, fix, bots } = checkoutConversation();
  const { projectId, projectTitle, workspaceRoot, baseSha } = fix.job;
  const source = {
    key: "support",
    revision: 1,
    kind: "mail",
    account: "care@example.invalid",
    label: "Customer care",
    sample: true,
  } as const;
  const id = "8da1ee82-ef71-45ad-b83e-1822c8ad9c89";
  const checkoutSetup = "4".repeat(64);
  const plan = {
    owner: fix.job.origin,
    id,
    revision: 1,
    checkoutSetup,
    projectId,
    projectTitle,
    workspaceRoot,
    baseSha,
    source,
    calendar: null,
    timeZone: "UTC",
    state: "review",
    expiresAt: fix.job.expiresAt,
  } as const;
  const before = bots("approval");
  using _environment = installFakeEnvironment([origin, projectWork], {
    bots: {
      ...before,
      bots: before.bots.map((bot) =>
        bot.id === BOT_ID ? { ...bot, revision: 2, workRevision: 1 } : bot,
      ),
    },
    botBrief: true,
    briefApps: true,
    privateFixes: true,
  });
  const disconnected = Promise.withResolvers<void>();
  const confirmed = Promise.withResolvers<void>();
  using _feed = answerRpc(WS_METHODS.privateFixFeed, recoverableFeed([], disconnected.promise));
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.succeed({ version: "one", sources: [source], unavailable: false }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  using _summary = answerRpc(WS_METHODS.morningReview, () =>
    Stream.succeed<MorningSnapshot>({ plan, report: null }).pipe(
      Stream.concat(
        Stream.fromEffect(
          Effect.as(
            Effect.promise(() => confirmed.promise),
            {
              plan: {
                ...plan,
                state: "active" as const,
                revision: 2,
                nextReportAt: "2099-01-02T08:00:00.000Z",
              },
              report: null,
            },
          ),
        ),
      ),
      Stream.concat(Stream.never),
    ),
  );
  const sent: MorningDecision[] = [];
  using _action = answerRpc(WS_METHODS.morningDecision, (decision: MorningDecision) => {
    sent.push(decision);
    if (decision.action === "confirm") confirmed.resolve();
    return Effect.void;
  });
  await using app = await renderApp(homePath, { boringSidebarEnabled: false });
  await revealHomeTools();
  await page.getByRole("button", { name: "Brief me" }).click();
  await page.getByRole("button", { name: "Morning plan" }).click();
  const choice = page.getByRole("checkbox", {
    name: "Prepare one private fix each morning",
  });
  await expect.element(choice, { timeout: 2500 }).not.toBeChecked();
  await expect.element(page.getByRole("button", { name: "Save read-only plan" })).toBeEnabled();
  await choice.click();
  const enable = page.getByRole("button", { name: "Enable morning preparation" });
  await expect.element(enable).toBeEnabled();
  expect(sent).toEqual([]);
  await act(async () => disconnected.resolve());
  await expect.element(enable).toBeDisabled();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await enable.click();
  const pause = page.getByRole("button", { name: "Pause plan" });
  await expect.element(pause).toBeEnabled();
  await expect.element(page.getByText(/Next report/)).toBeVisible();
  expect(sent).toEqual([{ id, revision: 1, action: "confirm", checkoutSetup }]);
  await page.getByRole("button", { name: "Revoke", exact: true }).click();
  const revoke = page.getByRole("alertdialog");
  await expect.element(revoke.getByRole("button", { name: "Revoke plan" })).toBeVisible();
  expect(sent).toHaveLength(1);
  await revoke.getByRole("button", { name: "Cancel" }).click();
  await pause.click();
  expect(sent.at(-1)).toEqual({ id, revision: 2, action: "pause" });
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("lets the owner stop a morning plan without source access or a new read", async () => {
  const { origin, fix, bots } = checkoutConversation();
  const id = "8da1ee82-ef71-45ad-b83e-1822c8ad9c89";
  using _environment = installFakeEnvironment([origin, projectWork], {
    bots: bots("approval"),
    botBrief: true,
    briefApps: true,
    privateFixes: true,
  });
  using _feed = answerRpc(
    WS_METHODS.privateFixFeed,
    recoverableFeed([], Promise.withResolvers<void>().promise),
  );
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.succeed({ version: "two", sources: [], unavailable: true }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  using _summary = answerRpc(WS_METHODS.morningReview, () =>
    Stream.succeed<MorningSnapshot>({
      plan: null,
      report: null,
      restricted: { owner: fix.job.origin, id, revision: 3, state: "active" },
    }).pipe(Stream.concat(Stream.never)),
  );
  const sent: MorningDecision[] = [];
  using _action = answerRpc(WS_METHODS.morningDecision, (decision: MorningDecision) => {
    sent.push(decision);
    return Effect.void;
  });
  await using app = await renderApp(homePath, { boringSidebarEnabled: false });
  await revealHomeTools();
  await page.getByRole("button", { name: "Brief me" }).click();
  await page.getByRole("button", { name: "Morning plan" }).click();
  const region = page.getByRole("region", { name: "Morning plan" });
  await expect
    .element(region.getByText(/Plan details are hidden/), { timeout: 2200 })
    .toBeVisible();
  await expect
    .element(region.getByRole("button", { name: "Read morning brief" }))
    .not.toBeInTheDocument();
  await expect.element(region.getByRole("button", { name: "Review plan" })).not.toBeInTheDocument();
  await expect.element(region.getByRole("button", { name: "Pause plan" })).toBeEnabled();
  await region.getByRole("button", { name: "Revoke", exact: true }).click();
  expect(sent).toEqual([]);
  await page.getByRole("alertdialog").getByRole("button", { name: "Revoke plan" }).click();
  expect(sent).toEqual([{ id, revision: 3, action: "revoke" }]);
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("jumps from a morning report to the matching earlier result without leaving Home", async () => {
  const { origin, worker, fix, bots } = checkoutConversation();
  const history = threadWithHistory(home.id, 14);
  const planId = "0b2a4104-14e9-481a-8fb3-18b7de070a03";
  const source = {
    key: "support",
    revision: 1,
    kind: "mail",
    account: "care@example.invalid",
    label: "Customer care",
    sample: true,
  } as const;
  const assignment = {
    id: planId,
    revision: 2,
    source: { key: source.key, revision: 1 },
    entry: "case-one",
    entryRevision: 1,
  };
  const { projectId, projectTitle, workspaceRoot, baseSha } = fix.job;
  const first: FixResult = {
    ...fix,
    job: {
      ...fix.job,
      source: "support",
      preparedByPlan: true,
      runId: null,
      worker: null,
      workerName: null,
      createdAt: "2026-03-15T09:00:00.000Z",
      assignment,
    },
  };
  const next: FixResult = {
    job: {
      ...fix.job,
      jobId: "0b2a4104-14e9-481a-8fb3-18b7de070a02",
      source: "support",
      assignment: { ...assignment, revision: 1 },
      phase: "expired",
      baselineId: null,
      afterId: null,
      threadId: null,
      runId: null,
    },
    proof: null,
  };
  const snapshot: MorningSnapshot = {
    plan: {
      id: planId,
      revision: 2,
      state: "active",
      owner: fix.job.origin,
      projectId,
      projectTitle,
      workspaceRoot,
      baseSha,
      source,
      calendar: null,
      timeZone: "UTC",
      expiresAt: fix.job.expiresAt,
    },
    report: {
      observedAt: fix.job.updatedAt,
      sourceVersion: "one",
      limited: false,
      brief: null,
      meetings: [],
      items: [
        {
          entry: assignment.entry,
          entryRevision: 1,
          at: fix.job.updatedAt,
          due: null,
          title: "Guest order charged shipping",
          eligible: true,
        },
      ],
    },
  };
  using _environment = installFakeEnvironment(
    [{ ...origin, items: history.items, runs: history.runs }, worker, projectWork],
    {
      bots: bots("expired"),
      botBrief: true,
      briefApps: true,
      privateFixes: true,
    },
  );
  const disconnect = Promise.withResolvers<void>();
  using _feed = answerRpc(
    WS_METHODS.privateFixFeed,
    recoverableFeed([next, first], disconnect.promise),
  );
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.succeed({ version: "one", sources: [source], unavailable: false }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  using _morning = answerRpc(WS_METHODS.morningReview, () =>
    Stream.succeed(snapshot).pipe(Stream.concat(Stream.never)),
  );
  await using app = await renderApp(homePath, { boringSidebarEnabled: false });
  await revealHomeTools();
  await page.getByRole("button", { name: "Brief me" }).click();
  await page.getByRole("button", { name: "Morning plan" }).click();
  const view = page.getByRole("button", { name: "Show checkout result" });
  await expect.element(view, { timeout: 2500 }).toBeVisible();
  await view.click();
  const earlier = page
    .getByRole("article", { name: "Guest checkout result" })
    .getByRole("button", { name: "3 checks passed" });
  await expect.element(earlier, { timeout: 2200 }).toHaveFocus();
  await expect.element(page.getByText("Local checkout check · No model used")).toBeVisible();
  await expect.element(earlier, { timeout: 2000 }).toHaveAttribute("aria-expanded", "true");
  const preview = page.getByRole("button", { name: "Try checkout" });
  await expect.element(preview).toBeVisible();
  expect(preview.element().getBoundingClientRect().bottom).toBeLessThan(
    page.getByTestId("bot-choice").element().getBoundingClientRect().top,
  );
  const bounds = earlier.element().getBoundingClientRect();
  expect(bounds.top).toBeGreaterThan(20);
  expect(bounds.bottom).toBeLessThan(
    page.getByTestId("composer-editor").element().getBoundingClientRect().top,
  );
  expect(app.router.state.location.pathname).toBe(homePath);
  await page.getByRole("button", { name: /Scroll to end/ }).click();
  await expect.element(view).toBeVisible();
  await act(async () => disconnect.resolve());
  await expect.element(view).not.toBeInTheDocument();
  await expect
    .element(page.getByText("Reconnect to this host to check the request."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Review private fix" })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Pause plan" })).toBeEnabled();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.element(view).toBeVisible();
  await page.getByRole("button", { name: "Close plan" }).click();
});

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

it("keeps proof but closes a pending repair when the plan changes", async () => {
  const { origin, worker, fix, bots } = checkoutConversation();
  using _environment = installFakeEnvironment([origin, worker], {
    bots: bots({ passed: 3 }),
    privateFixes: true,
  });
  const next = Promise.withResolvers<void>();
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [fix] }).pipe(
      Stream.concat(
        Stream.fromEffect(
          Effect.promise(async () => {
            await next.promise;
            return { results: [{ ...fix, planInactive: true }] };
          }),
        ),
      ),
      Stream.concat(Stream.never),
    ),
  );
  await using _app = await renderApp(homePath, { boringSidebarEnabled: false });
  const card = page.getByRole("article", { name: "Guest checkout result" });
  const more = card.getByRole("button", { name: "Checkout actions" });
  await more.click();
  await page.getByRole("menuitem", { name: "Request changes" }).click();
  await expect.element(card.getByRole("button", { name: "Repair and recheck" })).toBeVisible();
  next.resolve();
  await expect
    .element(card.getByText("This plan has changed or ended. You can still review the result."))
    .toBeVisible();
  await expect
    .element(card.getByRole("button", { name: "Repair and recheck" }))
    .not.toBeInTheDocument();
  await expect.element(card.getByRole("button", { name: "Try checkout" })).toBeVisible();
  await more.click();
  await expect.element(page.getByRole("menuitem", { name: "Dismiss" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Request changes" }).query()).toBeNull();
  expect(page.getByRole("menuitem", { name: "Recheck" }).query()).toBeNull();
});

it("keeps each checkout under its original reply across follow-ups, preview and rechecks", async () => {
  const { origin, worker, fix, bots } = checkoutConversation();
  using _environment = installFakeEnvironment([origin, worker, projectWork], {
    bots: bots({ passed: 3 }),
    botBrief: true,
    privateFixes: true,
  });
  const next = Promise.withResolvers<FixResult[]>();
  using _directory = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.succeed(bots({ passed: 3 })).pipe(
      Stream.concat(
        Stream.fromEffect(
          Effect.as(
            Effect.promise(() => next.promise),
            bots("approval"),
          ),
        ),
      ),
      Stream.concat(Stream.never),
    ),
  );
  const initial = { ...fix, job: { ...fix.job, createdAt: fix.job.updatedAt } };
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [initial] }).pipe(
      Stream.concat(
        Stream.fromEffect(Effect.promise(async () => ({ results: await next.promise }))),
      ),
      Stream.concat(Stream.never),
    ),
  );
  using _try = answerRpc(WS_METHODS.privateFixTry, (input: FixTry) =>
    Effect.succeed({ before: png, now: png, afterId: input.afterId }),
  );
  await using _app = await renderApp(homePath, { boringSidebarEnabled: false });
  await page.viewport(1344, 800);
  const cards = page.getByRole("article", { name: "Guest checkout result" });
  const first = cards.first();
  await expect.element(first).toBeVisible();
  await first.getByRole("button", { name: "Try checkout" }).click();
  const preview = first.getByRole("group", { name: "Subtotal" });
  await expect.element(preview).toBeVisible();
  const question = "Can I tell the customer it's live?";
  const answer = "The fix is still private. I can draft a reply for your review.";
  const time = DateTime.makeUnsafe("2026-12-20T09:14:00.000Z");
  const run = {
    ...runningRun(origin.id, "after-check", 2, "ask"),
    requestedAt: time,
    startedAt: time,
    completedAt: time,
    status: "completed" as const,
  };
  await act(async () => {
    await emitThreadEvent(origin.id, { type: "run.updated", payload: run });
    for (const item of [
      userItem(origin.id, run.id, "ask", 2, question),
      assistantItem(origin.id, run.id, "reply", 3, answer),
    ]) {
      await emitThreadEvent(origin.id, {
        type: "turn-item.updated",
        payload: { ...item, startedAt: time, updatedAt: time, completedAt: time },
      });
    }
    await emitThreadShell({ ...origin, runs: [...origin.runs, run] });
  });
  const after = page.getByText(answer);
  const follow = page.getByText(question);
  const position = () => {
    expect(first.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      follow.element().getBoundingClientRect().top + 1,
    );
    expect(after.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      page.getByTestId("composer-editor").element().getBoundingClientRect().top,
    );
    expect(after.element().getBoundingClientRect().top).toBeGreaterThan(0);
  };
  await expect.element(after).toBeVisible();
  await vi.waitFor(position);
  await expect.element(preview).toBeVisible();
  await first.getByRole("button", { name: "Close preview" }).click();
  await vi.waitFor(position);
  const createdAt = "2026-12-20T09:16:00.000Z";
  const second: FixResult = {
    job: {
      ...fix.job,
      jobId: "0b2a4104-14e9-481a-8fb3-18b7de070a02",
      phase: "proposed",
      threadId: null,
      runId: null,
      createdAt,
      updatedAt: createdAt,
      baselineId: null,
      afterId: null,
    },
    proof: null,
  };
  await act(async () =>
    next.resolve([
      second,
      { ...initial, job: { ...initial.job, revision: 6, updatedAt: "2026-12-20T09:19:00.000Z" } },
    ]),
  );
  await expect.element(cards.nth(1).getByRole("button", { name: "Approve once" })).toBeVisible();
  await vi.waitFor(() => {
    position();
    const consent = cards.nth(1).getByRole("button", { name: "Approve once" }).element();
    const shortcuts = chatTools().element().closest("[data-slot=composer-shell]")!;
    expect(consent.getBoundingClientRect().bottom + 4).toBeLessThanOrEqual(
      shortcuts.getBoundingClientRect().top,
    );
    expect(after.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
      cards.nth(1).element().getBoundingClientRect().top,
    );
  });
  await expect
    .element(page.getByTestId("sidebar-bots").getByText("Waiting for approval"))
    .toBeVisible();
  expect(cards.elements()).toHaveLength(2);
});

it("keeps a reader on earlier messages when a new checkout needs their attention", async () => {
  const { origin, worker, fix, bots } = checkoutConversation();
  using _try = answerRpc(WS_METHODS.privateFixTry, (input: FixTry) =>
    Effect.succeed({ before: png, now: png, afterId: input.afterId }),
  );
  const history = threadWithHistory(home.id, 8);
  using _environment = installFakeEnvironment(
    [{ ...origin, items: history.items, runs: history.runs }, worker],
    { bots: bots({ passed: 3 }), botBrief: true, privateFixes: true },
  );
  const next = Promise.withResolvers<FixResult[]>();
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [fix] }).pipe(
      Stream.concat(
        Stream.fromEffect(Effect.promise(async () => ({ results: await next.promise }))),
      ),
      Stream.concat(Stream.never),
    ),
  );
  await using _app = await renderApp(homePath, { boringSidebarEnabled: false });
  const card = page.getByRole("article", { name: "Guest checkout result" });
  await expect.element(card).toBeVisible();
  const viewport = card.element().closest<HTMLElement>(".messages-timeline-scroll")!;
  await vi.waitFor(() => expect(viewport.scrollTop).toBeGreaterThan(400));
  await card.getByRole("button", { name: "Try checkout" }).click();
  const preview = page.getByRole("group", { name: "Subtotal" });
  await expect.element(preview).toBeVisible();
  await act(() => viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));
  viewport.scrollTop -= 360;
  const end = page.getByRole("button", { name: /Scroll to end/ });
  await expect.element(end).toBeVisible();
  await revealHomeTools();
  const controls = page.getByTestId("bot-choice").element();
  await expect.element(page.getByRole("button", { name: "Brief me" })).toBeVisible();
  const backdrop = controls.parentElement!;
  expect(getComputedStyle(backdrop).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
  expect(backdrop.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(
    viewport.getBoundingClientRect().bottom - 1,
  );
  const top = viewport.scrollTop;
  const previousHeight = viewport.scrollHeight;
  const approval: FixResult = {
    job: {
      ...fix.job,
      jobId: "0b2a4104-14e9-481a-8fb3-18b7de070a02",
      phase: "proposed",
      threadId: null,
      runId: null,
      baselineId: null,
      afterId: null,
    },
    proof: null,
  };
  await act(async () => next.resolve([approval, fix]));
  const approve = page.getByRole("button", { name: "Approve once" });
  await expect.element(approve).toBeInTheDocument();
  await vi.waitFor(() => expect(viewport.scrollHeight).toBeGreaterThan(previousHeight));
  await expect.element(preview).toBeVisible();
  await expect.element(end).toBeVisible();
  expect(Math.abs(viewport.scrollTop - top)).toBeLessThan(2);
  await end.click();
  await expect.element(approve).toBeVisible();
  await vi.waitFor(() =>
    expect(approve.element().getBoundingClientRect().bottom).toBeLessThan(
      page.getByTestId("composer-editor").element().getBoundingClientRect().top,
    ),
  );
});

it("distinguishes kept, interrupted, expired, failed and stale evidence and hides it on feed loss", async () => {
  const { origin, worker, fix, bots } = checkoutConversation();
  const { after } = fix.proof!;
  const previous = { revision: after.revision, finishedAt: after.finishedAt };
  const failedRun: CheckoutRun = {
    ...after,
    passed: 1,
    failed: 2,
    exitCode: 1,
    diff: "- subtotalCents > 5000\n+ subtotalCents >= 5100",
    observations: after.observations.map((row) => ({
      ...row,
      totalCents: row.subtotalCents + 500,
      shippingCents: 500,
      passed: row.subtotalCents === 4999,
    })),
  };
  const states = [
    ["kept", "Kept locally"],
    ["stale", "Checkout changed · recheck needed"],
    ["failed", "2 checks failed"],
    ["stopped", "Interrupted · work preserved"],
    ["expired", "Approval expired"],
    ["unavailable", "Evidence unavailable"],
  ] as const;
  const updates = states.map(([phase, label], index) => {
    const planned = phase === "expired";
    const value: FixResult = {
      job: {
        ...fix.job,
        phase,
        revision: 5 + index,
        ...(planned
          ? { threadId: null, runId: null, baselineId: null, afterId: null }
          : { lastCheck: previous }),
        reason: phase === "stopped" ? "interrupted" : phase === "unavailable" ? "browser" : null,
      },
      proof:
        phase === "kept"
          ? fix.proof
          : phase === "failed"
            ? { baseline: fix.proof!.baseline, after: failedRun }
            : null,
    };
    return { phase, label, value, next: Promise.withResolvers<void>() };
  });
  const disconnect = Promise.withResolvers<void>();
  using _environment = installFakeEnvironment([origin, worker], {
    bots: bots({ passed: 3 }),
    botBrief: true,
    privateFixes: true,
  });
  using _status = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.succeed(bots({ passed: 3 })).pipe(
      Stream.concat(
        Stream.fromIterable(updates).pipe(
          Stream.mapEffect(({ next, phase }) =>
            Effect.promise(async () => {
              await next.promise;
              return bots(
                phase === "kept" ? { passed: 3 } : phase === "stopped" ? "interrupted" : phase,
              );
            }),
          ),
        ),
      ),
      Stream.concat(Stream.never),
    ),
  );
  let opened = 0;
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    ++opened > 1
      ? Stream.succeed({ results: [] }).pipe(Stream.concat(Stream.never))
      : Stream.succeed({
          results: [{ ...fix, job: { ...fix.job, approvedByDevice: "desktop" as const } }],
        }).pipe(
          Stream.concat(
            Stream.fromIterable(updates).pipe(
              Stream.mapEffect(({ next, value }) =>
                Effect.promise(async () => {
                  await next.promise;
                  return { results: [value] };
                }),
              ),
            ),
          ),
          Stream.concat(
            Stream.fromEffect(
              Effect.promise(() => disconnect.promise).pipe(
                Effect.andThen(
                  Effect.fail(new BotError({ code: "offline", message: "Feed closed" })),
                ),
              ),
            ),
          ),
        ),
  );
  await using _app = await renderApp(homePath, { boringSidebarEnabled: false });
  await page.viewport(1344, 740);
  const card = page.getByRole("article", { name: "Guest checkout result" });
  await expect.element(card.getByText("3 checks passed")).toBeVisible();
  await expect.element(card.getByText("Approved on desktop")).toBeVisible();
  for (const { phase, label, next } of updates) {
    await act(async () => next.resolve());
    await expect.element(card.getByText(label, { exact: true })).toBeVisible();
    await expect.element(card.getByText("3 checks passed")).not.toBeInTheDocument();
    if (phase === "failed" || phase === "stale" || phase === "unavailable") {
      await expect
        .element(card.getByRole("button", { name: label }))
        .toHaveClass("text-warning-foreground");
    }
    if (phase === "stale" || phase === "unavailable") {
      expect(card.getByText(/Last recorded check/).element().textContent).toContain(
        previous.revision.slice(0, 10),
      );
      await expect.element(card.getByRole("button", { name: "Recheck" })).toBeVisible();
    }
    if (phase !== "kept" && phase !== "failed")
      await expect
        .element(card.getByRole("button", { name: "Try checkout" }))
        .not.toBeInTheDocument();
    if (phase === "expired")
      await expect
        .element(card.getByRole("button", { name: "Approve once" }))
        .not.toBeInTheDocument();
    expect(card.element().scrollWidth).toBeLessThanOrEqual(card.element().clientWidth + 1);
  }
  await act(async () => disconnect.resolve());
  await expect.element(card).not.toBeInTheDocument();
  await expect
    .element(page.getByText("Reconnect to this host to check the request."), { timeout: 2500 })
    .toBeVisible();
  await expect.element(page.getByText(fix.job.workspaceRoot)).not.toBeInTheDocument();
  await revealHomeTools();
  await page.getByRole("button", { name: "Brief me" }).click();
  await expect.element(page.getByRole("button", { name: "Close brief" })).toBeVisible();
  await expect
    .element(page.getByText("Reconnect to this host to check the request."))
    .toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect
    .element(page.getByText("Reconnect to this host to check the request."))
    .not.toBeInTheDocument();
  await expect.element(card).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Close brief" }).click();
  expect(opened).toBe(2);
});

it("keeps one approval, progress and verified card in the same Home with the user's draft and focus", async () => {
  const drafts = useComposerDraftStore.getState();
  using _drafts = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
  const { origin, worker, fix, bots } = checkoutConversation();
  const proposal: FixResult = {
    job: {
      ...fix.job,
      phase: "proposed",
      revision: 1,
      threadId: null,
      runId: null,
      baselineId: null,
      afterId: null,
    },
    proof: null,
  };
  const running: FixResult = {
    job: { ...fix.job, phase: "checking", revision: 2, baselineId: null, afterId: null },
    proof: null,
  };
  const start = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  const stages = <T,>(first: T, second: T, last: T) =>
    Stream.succeed(first).pipe(
      Stream.concat(
        Stream.fromEffect(
          Effect.as(
            Effect.promise(() => start.promise),
            second,
          ),
        ),
      ),
      Stream.concat(
        Stream.fromEffect(
          Effect.as(
            Effect.promise(() => done.promise),
            last,
          ),
        ),
      ),
      Stream.concat(Stream.never),
    );
  using _environment = installFakeEnvironment([origin], {
    bots: bots("approval"),
    botBrief: true,
    privateFixes: true,
  });
  using _directory = answerRpc(WS_METHODS.botsSubscribe, () =>
    stages(bots("approval"), bots("working"), bots({ passed: 3 })),
  );
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    stages({ results: [proposal] }, { results: [running] }, { results: [fix] }),
  );
  const commands: FixAction[] = [];
  const receipt = Promise.withResolvers<void>();
  using _action = answerRpc(WS_METHODS.privateFixAction, (input: FixAction) => {
    commands.push(input);
    return Effect.as(
      Effect.promise(() => {
        start.resolve();
        return receipt.promise;
      }),
      {
        jobId: proposal.job.jobId,
        revision: 2,
      },
    );
  });
  const homePath = `/${ENVIRONMENT_ID}/${home.id}`;
  await using app = await renderApp(homePath, { boringSidebarEnabled: false });
  await page.viewport(1344, 660);
  const card = page.getByRole("article", { name: "Guest checkout result" });
  const status = page.getByTestId("sidebar-bots");
  await expect.element(status.getByText("Waiting for approval")).toBeVisible();
  expect(sidebarRow(worker.id)).toBeNull();
  await expect.element(card.getByRole("button", { name: "Open in Code" })).not.toBeInTheDocument();
  await expect.element(card.getByText("Private worktree", { exact: false })).toBeVisible();
  await expect.element(card.getByText(fix.job.workspaceRoot)).not.toBeVisible();
  await expect.element(card.getByText(/up to 2 minutes/)).toBeVisible();
  const reviewScope = card.getByRole("button", { name: "Review scope" });
  await reviewScope.click();
  await expect.element(card.getByText(fix.job.workspaceRoot)).toBeVisible();
  await reviewScope.click();
  await expect.element(card.getByText(fix.job.workspaceRoot)).not.toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await revealHomeTools();
  await page.getByRole("button", { name: "Brief me" }).click();
  await expect.element(page.getByRole("button", { name: "Close brief" })).toBeVisible();
  await expect
    .element(card.getByRole("button", { name: "Approve once" }), { timeout: 2300 })
    .toBeVisible();
  const checkNarrowActions = async (label: string) => {
    await page.viewport(390, 844);
    const action = card.getByRole("button", { name: label, exact: true });
    await expect.element(action).toBeVisible();
    await vi.waitFor(() => {
      const bounds = action.element().getBoundingClientRect();
      expect(bounds.top).toBeGreaterThan(40);
      expect(bounds.bottom).toBeLessThan(editor.element().getBoundingClientRect().top);
      expect(bounds.left).toBeGreaterThanOrEqual(0);
      expect(bounds.right).toBeLessThanOrEqual(390);
    });
    await page.viewport(1344, 660);
  };
  await expect.element(card.getByText("Needs approval", { exact: true })).toBeVisible();
  await expect.element(card.getByText("Guest shipping", { exact: true })).toBeVisible();
  await checkNarrowActions("Approve once");
  await page.getByRole("button", { name: "Close brief" }).click();
  await editor.click();
  await userEvent.keyboard("Keep my draft");
  await card.getByRole("button", { name: "Approve once" }).click();
  await expect.element(status.getByText("Working")).toBeVisible();
  await act(() => emitThreadShell(worker));
  await expect.element(card.getByText("Reproducing the guest total")).toBeVisible();
  await expect.element(card.getByRole("button", { name: "Open in Code" })).toBeVisible();
  await page.getByRole("button", { name: "Checkout demo" }).click();
  const request = page.getByRole("region", { name: "Private checkout" });
  await expect.element(request.getByRole("button", { name: "Review request" })).toBeVisible();
  await expect.element(card.getByRole("button", { name: "Stop" })).toBeVisible();
  await checkNarrowActions("Stop");
  const stop = card.getByRole("button", { name: "Stop", exact: true }).element();
  const openWorker = card.getByRole("button", { name: "Open in Code" }).element();
  expect(stop.compareDocumentPosition(openWorker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(card.getByRole("button", { name: "Stop", exact: true }).element()).not.toBeDisabled();
  await act(async () => receipt.resolve());
  await request.getByRole("button", { name: "Cancel" }).click();
  await editor.click();
  await act(async () => {
    done.resolve();
  });
  await expect.element(status.getByText("3 checks passed")).toBeVisible();
  await expect.element(card.getByText("3 checks passed")).toBeVisible();
  expect(card.elements()).toHaveLength(1);
  await expect.element(editor).toHaveFocus();
  await expect.element(editor).toHaveTextContent("Keep my draft");
  expect(app.router.state.location.pathname).toBe(homePath);
  expect(commands).toEqual([{ action: "approve", jobId: fix.job.jobId, revision: 1 }]);
});

it("keeps the Home conversation, checkout and primary actions readable at desktop and narrow widths", async () => {
  const views = useSplitViews.getState();
  using _views = { [Symbol.dispose]: () => useSplitViews.setState(views, true) };
  useSplitViews.setState(emptyViews, true);
  const { origin, worker, fix, bots } = checkoutConversation();
  using _environment = installFakeEnvironment([origin, worker, projectWork], {
    bots: bots({ passed: 3 }),
    botBrief: true,
    privateFixes: true,
  });
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [fix] }).pipe(Stream.concat(Stream.never)),
  );
  const requested: number[] = [];
  using _try = answerRpc(WS_METHODS.privateFixTry, (input: FixTry) => {
    requested.push(input.subtotalCents);
    return Effect.succeed({ before: png, now: png, afterId: input.afterId });
  });
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${home.id}`, {
    boringSidebarEnabled: false,
  });
  const result = page.getByRole("article", { name: "Guest checkout result" });
  const beside = result.getByRole("button", { name: "Open beside" });
  await expect.element(result).toBeVisible();
  await expect.element(result.getByText("3 checks passed").first()).toBeVisible();
  await expect.element(page.getByTestId("sidebar-bots").getByText("3 checks passed")).toBeVisible();
  await expect.element(page.getByText(/Bolt can reproduce/)).toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Message Loopy" })).toBeVisible();
  for (const width of [1344, 390]) {
    await page.viewport(width, width === 390 ? 805 : 800);
    if (width === 390) await expect.element(beside).not.toBeInTheDocument();
    else await expect.element(beside).toBeVisible();
    await expect.element(result.getByRole("button", { name: "Open in Code" })).toBeVisible();
    await expect.element(result.getByRole("button", { name: "Try checkout" })).toBeVisible();
    const element = result.element();
    const rect = element.getBoundingClientRect();
    expect(rect.height).toBeLessThanOrEqual(166);
    if (width === 1344) {
      expect(rect.width).toBeCloseTo(390, 0);
      expect(beside.element().getBoundingClientRect().top).toBeLessThan(
        result.getByRole("button", { name: "Try checkout" }).element().getBoundingClientRect()
          .bottom,
      );
    }
    for (const control of element.querySelectorAll("summary,button[aria-expanded]")) {
      if (!control.checkVisibility()) continue;
      expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    }
    expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth + 1);
    const lane = element.closest(".chat-content-lane");
    expect(lane).not.toBeNull();
    expect(
      Math.abs(
        element.getBoundingClientRect().left -
          document.querySelector("[data-slot='composer-shell']")!.getBoundingClientRect().left,
      ),
    ).toBeLessThanOrEqual(1);
    expect(element.scrollHeight).toBeLessThanOrEqual(element.clientHeight + 1);
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${home.id}`);
  }
  await page.viewport(1344, 800);
  const actions = result.getByRole("button", { name: "Checkout actions" });
  await actions.click();
  await expect.element(page.getByRole("menuitem", { name: "Keep locally" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Checks and changes" }).click();
  await expect.element(result.getByRole("table")).toBeVisible();
  const table = result.getByRole("table").element();
  await result.getByText("Checks and changes").click();
  expect(table).not.toBeVisible();
  await actions.click();
  await page.getByRole("menuitem", { name: "Scope and worktree" }).click();
  await expect.element(result.getByText(fix.job.workspaceRoot, { exact: true })).toBeVisible();
  await result.getByText("Scope and worktree").click();
  await page.getByRole("button", { name: "Loopy details" }).click();
  const details = page.getByRole("dialog");
  await expect.element(details.getByText("Ask before starting project work")).toBeVisible();
  await expect.element(details.getByText("Home · No project")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(details).not.toBeInTheDocument();
  await result.getByRole("button", { name: "Try checkout" }).click();
  const subtotals = result.getByRole("group", { name: "Subtotal" });
  const current = subtotals.getByRole("button", { name: "$50.00" });
  await expect.element(current).toHaveAttribute("aria-pressed", "true");
  await page.viewport(390, 844);
  const beforeToggle = result.getByRole("button", { name: "Before · recorded" });
  const nowToggle = result.getByRole("button", { name: "Now · this worktree" });
  await expect.element(nowToggle, { timeout: 1700 }).toHaveAttribute("aria-pressed", "true");
  await beforeToggle.click();
  await expect.element(result.getByRole("img", { name: "Before · recorded" })).toBeVisible();
  await expect.element(nowToggle).toHaveAttribute("aria-pressed", "false");
  await nowToggle.click();
  await expect.element(result.getByRole("img", { name: "Now · this worktree" })).toBeVisible();
  await page.viewport(1344, 800);
  await expect.element(beforeToggle, { timeout: 2500 }).not.toBeInTheDocument();
  await expect.element(result.getByRole("img", { name: "Before · recorded" })).toBeVisible();
  const above = subtotals.getByRole("button", { name: "$50.01" });
  await above.click();
  await expect.element(above).toHaveAttribute("aria-pressed", "true");
  await expect.element(current).toHaveAttribute("aria-pressed", "false");
  expect(requested).toEqual([5000, 5001]);
  await result.getByRole("button", { name: "Close preview" }).click();
  await beside.click();
  await expect.element(page.getByRole("button", { name: "Back to Loopy" })).toBeVisible();
  const homeKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, home.id));
  const workerKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, worker.id));
  const assertSplit = async (active: string) => {
    await vi.waitFor(() => expect(activePane()).toBe(active));
    await expect.element(result.nth(0)).toBeVisible();
    await expect.element(result.nth(1)).toBeVisible();
    await expect
      .element(result.nth(0).getByRole("button", { name: "Focus thread" }), { timeout: 2200 })
      .toBeVisible();
    expect(
      result
        .elements()
        .map((card) => card.closest("[data-thread-pane]")?.getAttribute("data-thread-pane")),
    ).toEqual([homeKey, workerKey]);
    return result.elements().map((card) => card.getBoundingClientRect().toJSON());
  };
  const before = await assertSplit(workerKey);
  const editors = page.getByTestId("composer-editor");
  await editors.first().click();
  expect(await assertSplit(homeKey)).toEqual(before);
  await editors.nth(1).click();
  expect(await assertSplit(workerKey)).toEqual(before);
  const pair = page.getByRole("button", { name: "Loopy + Guest shipping" });
  await expect.element(pair).toHaveAttribute("aria-expanded", "false");
  await pair.click();
  const expanded = page.getByRole("button", { name: /^Split view 1/ });
  await expect.element(expanded).toHaveAttribute("aria-expanded", "true");
  await expanded.click();
  await expect.element(pair).toHaveAttribute("aria-expanded", "false");
  const workerReply = page.getByText("I updated the free shipping condition in checkout.html.");
  await expect.element(workerReply).toBeVisible();
  const replyRow = workerReply.element().closest("[data-timeline-row-kind=message]")!;
  const author = replyRow.querySelector('[aria-label="Bolt"]')!;
  expect(author.getBoundingClientRect().bottom).toBeLessThan(
    workerReply.element().getBoundingClientRect().top,
  );
  expect(result.nth(1).element().querySelector('[aria-label="Bolt"]')).toBeNull();
  const panes = page.getByRole("button", { name: "Pane tools" });
  expect(panes.elements()).toHaveLength(2);
  await panes.nth(1).click();
  await page.getByRole("menuitemcheckbox", { name: "Toggle thread details panel" }).click();
  const paneDetails = page.getByRole("dialog", { name: "Thread details" });
  await expect.element(paneDetails).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(paneDetails).not.toBeInTheDocument();
  expect(await assertSplit(workerKey)).toEqual(before);
});

it("keeps a private result after earlier history when its worker reply has not loaded", async () => {
  const { origin, worker, fix, bots } = checkoutConversation();
  const history = threadWithHistory("earlier", 1);
  const earlier = history.runs[0]!;
  const visible = {
    ...worker,
    runs: [{ ...earlier, threadId: worker.id }],
    items: [
      userItem(worker.id, earlier.id, "earlier-user", 0, "Check the address field."),
      assistantItem(worker.id, earlier.id, "earlier-answer", 1, "The address is valid."),
    ],
  };
  using _environment = installFakeEnvironment([origin, visible], {
    bots: bots({ passed: 3 }),
    botBrief: true,
    privateFixes: true,
  });
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [fix] }).pipe(Stream.concat(Stream.never)),
  );
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${worker.id}`, {
    boringSidebarEnabled: false,
  });
  const card = page.getByRole("article", { name: "Guest checkout result" });
  await expect.element(card).toBeVisible();
  const previous = page
    .getByText("The address is valid.")
    .element()
    .closest("[data-timeline-row-kind=message]")!;
  expect(previous.querySelector('[aria-label="Bolt"]')).toBeNull();
  expect(previous.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    card.element().getBoundingClientRect().top,
  );
});

it("keeps the return to Home in the worker header after several later turns at 390px", async () => {
  const { origin, worker, fix, bots } = checkoutConversation();
  const history = threadWithHistory(worker.id, 14);
  using _environment = installFakeEnvironment(
    [origin, { ...worker, items: history.items, runs: history.runs }],
    { bots: bots({ passed: 3 }), botBrief: true, privateFixes: true },
  );
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [fix] }).pipe(Stream.concat(Stream.never)),
  );
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${worker.id}`, {
    boringSidebarEnabled: false,
  });
  await page.viewport(390, 844);
  const back = page.getByRole("button", { name: "Back to Loopy" });
  await expect.element(back, { timeout: 2400 }).toBeVisible();
  expect(back.element().closest("article")).toBeNull();
  const bounds = back.element().getBoundingClientRect();
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  const header = back.element().closest("[data-chat-header]")!.getBoundingClientRect();
  expect(header.top).toBeLessThanOrEqual(44);
  expect(bounds.top).toBeGreaterThanOrEqual(header.top);
  expect(bounds.bottom).toBeLessThanOrEqual(header.bottom);
  await back.click();
  await vi.waitFor(() => expect(app.router.state.location.pathname).toBe(homePath));
  await expect.element(back).not.toBeInTheDocument();
});

it("keeps one collapsed attention cue and follows the Home job from the shared bot directory", async () => {
  const summary = (status?: BotCheckoutStatus): BotDirectory => ({
    bots: [
      {
        ...scout(home.id),
        ...(status ? { checkout: { status, updatedAt: "2026-12-20T09:12:00.000Z" } } : {}),
      },
    ],
    connectors: [],
  });
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    privateFixes: true,
  });
  const updates = [
    ["working", "Working"],
    [{ passed: 3 }, "3 checks passed"],
    ["stale", "Recheck needed"],
    ["failed", "Checkout failed"],
    [undefined, /^Chat · /],
  ] as const;
  const channel = updates.map(([value, label]) => ({
    value,
    label,
    next: Promise.withResolvers<BotDirectory>(),
  }));
  using _bots = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.succeed(summary("approval")).pipe(
      Stream.concat(
        Stream.fromIterable(channel).pipe(
          Stream.mapEffect(({ next }) => Effect.promise(() => next.promise)),
        ),
      ),
      Stream.concat(Stream.never),
    ),
  );
  let opened = 0;
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () => {
    opened++;
    return Stream.never;
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });
  const bots = page.getByTestId("sidebar-bots");
  const toggle = bots.getByRole("button", { name: "Bots", exact: true });
  await expect.element(bots.getByText("Waiting for approval")).toBeVisible();
  await toggle.click();
  await expect.element(bots.getByRole("img", { name: "Needs you" })).toBeVisible();
  await expect.element(toggle).toHaveAccessibleDescription("Needs you");
  await toggle.click();
  for (const { value, label, next } of channel) {
    await act(async () => {
      next.resolve(summary(value));
    });
    await expect.element(bots.getByText(label, { exact: true })).toBeVisible();
  }
  expect(opened).toBe(1);
});

it("shows ordinary questions, approvals and failures on collapsed Bots without private fixes", async () => {
  const asking = threadWithQuestion(home.id, "Who should review this?");
  const request = asking.runtimeRequests![0]!;
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    privateFixes: false,
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });
  const bots = page.getByTestId("sidebar-bots");
  const toggle = bots.getByRole("button", { name: "Bots", exact: true });
  const cue = bots.getByRole("img", { name: "Needs you" });
  const add = bots.getByRole("button", { name: "New bot" });
  await expect.element(bots.getByText("Jira Scout")).toBeVisible();
  await toggle.click();
  const before = add.element().getBoundingClientRect().left;
  const failure = { ...home.runs[0]!, status: "failed" as const };
  for (const update of [
    { pendingRuntimeRequest: request },
    { pendingRuntimeRequest: { ...request, kind: "command" as const } },
    { runs: [failure], lastVisitedAt: null },
  ]) {
    await act(() => emitThreadShell({ ...home, ...update }));
    await expect.element(cue, { timeout: 2200 }).toBeVisible();
    await expect.element(toggle).toHaveAccessibleDescription("Needs you");
    expect(cue.elements()).toHaveLength(1);
    expect(cue.element().getBoundingClientRect().width).toBeGreaterThan(20);
    expect(add.element().getBoundingClientRect().left).toBeCloseTo(before, 0);
    expect(isThreadSubscribed(home.id)).toBe(false);
    await act(() => emitThreadShell(home));
    await expect.element(cue).not.toBeInTheDocument();
  }
  await toggle.click();
});

it("shows Home working and failed ahead of an older verified result", async () => {
  const { origin, bots } = checkoutConversation();
  using _environment = installFakeEnvironment([origin, projectWork], {
    bots: bots({ passed: 3 }),
    privateFixes: true,
  });
  using _feed = answerRpc(WS_METHODS.privateFixFeed, () => Stream.never);
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });
  const sidebar = page.getByTestId("sidebar-bots");
  const pass = sidebar.getByText("3 checks passed");
  await expect.element(pass).toBeVisible();
  // The directory can deliver a result before the shell subscribes to project updates.
  await vi.waitFor(() => expect(sidebarRow(projectWork.id)).not.toBeNull());
  const time = DateTime.makeUnsafe("2026-12-20T09:14:00.000Z");
  const active = {
    ...runningRun(home.id, "follow-up", 2, "user-follow-up"),
    requestedAt: time,
    startedAt: time,
  };
  for (const [status, label] of [
    ["running", "Working"],
    ["failed", "Chat failed"],
  ] as const) {
    await act(() => emitThreadShell({ ...origin, runs: [...origin.runs, { ...active, status }] }));
    await expect
      .element(sidebar.getByText(label, { exact: true }), { timeout: 2200 })
      .toBeVisible();
    await expect.element(pass).not.toBeInTheDocument();
  }
  expect(isThreadSubscribed(home.id)).toBe(false);
});

it("opening a failed Home settles its row and collapsed cue on a host without checkouts", async () => {
  const { threadLastVisitedAtById } = useUiStateStore.getState();
  using _state = {
    [Symbol.dispose]: () => useUiStateStore.setState({ threadLastVisitedAtById }),
  };
  useUiStateStore.setState({ threadLastVisitedAtById: {} });
  const failed = {
    ...home,
    visitsKeptByClient: true as const,
    runs: [{ ...home.runs[0]!, status: "failed" as const }],
  };
  using _environment = installFakeEnvironment([failed, projectWork], {
    bots: directory(home.id),
    privateFixes: false,
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });
  const sidebar = page.getByTestId("sidebar-bots");
  const toggle = sidebar.getByRole("button", { name: "Bots", exact: true });
  await expect.element(sidebar.getByText("Chat failed")).toBeVisible();
  await toggle.click();
  await expect.element(toggle).toHaveAccessibleDescription("Needs you");
  await toggle.click();
  await sidebar.getByRole("button", { name: "Open Jira Scout Home" }).click();
  await expect.element(sidebar.getByText("Continue chatting"), { timeout: 2500 }).toBeVisible();
  await toggle.click();
  await expect.element(toggle).not.toHaveAccessibleDescription("Needs you");
  await toggle.click();
});

it("keeps an unread Home failure visible when an approval expires or work is interrupted", async () => {
  const { origin, bots } = checkoutConversation();
  const time = DateTime.makeUnsafe("2026-12-20T09:14:00.000Z");
  const failed = {
    ...origin,
    runs: [{ ...home.runs[0]!, status: "failed" as const, completedAt: time }],
  };
  const updates = ["expired", "approval", "interrupted", "approval", "stopped"] as const;
  const channel = updates.map((status) => ({ status, next: Promise.withResolvers<void>() }));
  using _environment = installFakeEnvironment([failed, projectWork], {
    bots: bots("approval"),
    privateFixes: true,
  });
  using _bots = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.succeed(bots("approval")).pipe(
      Stream.concat(
        Stream.fromIterable(channel).pipe(
          Stream.mapEffect(({ status, next }) =>
            Effect.promise(async () => {
              await next.promise;
              return bots(status, "2026-12-20T09:18:00.000Z");
            }),
          ),
        ),
      ),
      Stream.concat(Stream.never),
    ),
  );
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });
  const sidebar = page.getByTestId("sidebar-bots");
  const toggle = sidebar.getByRole("button", { name: "Bots", exact: true });
  await expect.element(sidebar.getByText("Waiting for approval")).toBeVisible();
  for (const { status, next } of channel) {
    await act(async () => next.resolve());
    const label = status === "approval" ? "Waiting for approval" : "Chat failed";
    await expect.element(sidebar.getByText(label), { timeout: 1800 }).toBeVisible();
    await toggle.click();
    await expect.element(toggle).toHaveAccessibleDescription("Needs you");
    await toggle.click();
  }
  await act(() => emitThreadShell({ ...failed, lastVisitedAt: time }));
  await expect.element(sidebar.getByText("Stopped")).toBeVisible();
  await toggle.click();
  await expect.element(toggle).not.toHaveAccessibleDescription("Needs you");
  await toggle.click();
});

it.each(["unread", "read", "usage limit"])(
  "a later approval and checkout replace the Home failure (%s)",
  async (state) => {
    const { origin, bots } = checkoutConversation();
    const time = DateTime.makeUnsafe("2026-12-20T09:14:00.000Z");
    const failed = {
      ...origin,
      runs: [{ ...home.runs[0]!, status: "failed" as const, completedAt: time }],
    };
    const approval = Promise.withResolvers<BotDirectory>();
    const newer = Promise.withResolvers<BotDirectory>();
    using _environment = installFakeEnvironment([failed, projectWork], {
      bots: bots({ passed: 3 }),
      privateFixes: true,
    });
    using _bots = answerRpc(WS_METHODS.botsSubscribe, () =>
      Stream.succeed(bots({ passed: 3 })).pipe(
        Stream.concat(Stream.fromEffect(Effect.promise(() => approval.promise))),
        Stream.concat(Stream.fromEffect(Effect.promise(() => newer.promise))),
        Stream.concat(Stream.never),
      ),
    );
    using _feed = answerRpc(WS_METHODS.privateFixFeed, () => Stream.never);
    await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
      boringSidebarEnabled: false,
    });
    const sidebar = page.getByTestId("sidebar-bots");
    const failure = sidebar.getByText("Chat failed", { exact: true });
    await expect.element(failure).toBeVisible();
    if (state === "read") {
      await act(() => emitThreadShell({ ...failed, lastVisitedAt: time }));
      await expect.element(sidebar.getByText("Continue chatting"), { timeout: 2200 }).toBeVisible();
    }
    if (state === "usage limit") {
      await act(() => emitThreadShell({ ...failed, lastErrorClass: "usage_limit" }));
      await expect
        .element(sidebar.getByText("Usage limit reached"), { timeout: 2200 })
        .toBeVisible();
    }
    await expect.element(sidebar.getByText("3 checks passed")).not.toBeInTheDocument();
    await act(async () => approval.resolve(bots("approval", "2026-12-20T09:15:00.000Z")));
    await expect.element(sidebar.getByText("Waiting for approval")).toBeVisible();
    await expect.element(failure).not.toBeInTheDocument();
    await act(async () => newer.resolve(bots({ passed: 3 }, "2026-12-20T09:18:00.000Z")));
    await expect.element(sidebar.getByText("3 checks passed")).toBeVisible();
    await expect.element(failure).not.toBeInTheDocument();
  },
);

it("offers a private check for an attached screenshot in a direct coding thread and keeps the attachment local", async () => {
  const coding = threadWithHistory("direct", 1);
  const ref = scopeThreadRef(ENVIRONMENT_ID, coding.id);
  const drafts = useComposerDraftStore.getState();
  using _restore = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
  using _environment = installFakeEnvironment([coding], {
    bots: directory(null),
    privateFixes: true,
  });
  const disconnect = Promise.withResolvers<void>();
  using _feed = answerRpc(WS_METHODS.privateFixFeed, recoverableFeed([], disconnect.promise));
  const commands: FixAction[] = [];
  using _action = answerRpc(WS_METHODS.privateFixAction, (input: FixAction) => {
    commands.push(input);
    return Effect.succeed({ jobId: "0b2a4104-14e9-481a-8fb3-18b7de070a01", revision: 1 });
  });
  drafts.setPrompt(ref, "Private order details");
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${coding.id}`);
  const trigger = page.getByRole("button", { name: "Checkout demo" });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent("Private order details");
  await expect.element(trigger).not.toBeInTheDocument();
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const file = new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "private.png", {
    type: "image/png",
  });
  await act(() => {
    drafts.addImage(ref, {
      id: "shot",
      name: file.name,
      type: "image",
      file,
      mimeType: file.type,
      sizeBytes: file.size,
      previewUrl: "data:image/png;base64," + png,
    });
  });
  await expect.element(trigger).toBeVisible();
  await trigger.click();
  await expect.element(page.getByRole("img", { name: "Checkout screenshot" })).toBeVisible();
  const review = page.getByRole("button", { name: "Review request" });
  await expect.element(review).toBeDisabled();
  await page.getByRole("checkbox", { name: /Did a guest/ }).click();
  const report = page.getByRole("textbox", { name: "Bug report" });
  await report.fill("Shipping charged twice");
  await expect.element(review).toBeEnabled();
  await act(async () => disconnect.resolve());
  await expect
    .element(page.getByText("Reconnect to this host to check the request."))
    .toBeVisible();
  await expect.element(report).toHaveValue("Shipping charged twice");
  await expect.element(review).toBeDisabled();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.element(review).toBeEnabled();
  await expect.element(report).toHaveValue("Shipping charged twice");
  expect(commands).toEqual([]);
  await review.click();
  await expect.element(review).not.toBeInTheDocument();
  expect(commands).toEqual([
    {
      action: "propose",
      projectId: PROJECT_ID,
      origin: { kind: "thread", threadId: coding.id, leadRevision: null },
      worker: null,
      source: "screenshot",
      guest: true,
      access: "repair",
    },
  ]);
  await expect.element(editor).toHaveTextContent("Private order details");
  expect(drafts.getComposerDraft(ref)?.images[0]?.id).toBe("shot");
  expect(dispatchedCommands().some((c) => c.type === "message.dispatch")).toBe(false);
});

it("reviews a project repair from Home without sending the original draft or starting work", async () => {
  const drafts = useComposerDraftStore.getState();
  using _restore = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
  const worker = {
    ...scout(null),
    id: "67d18e6a-c8da-4eef-b49d-aaaf0b86ac51",
    name: "Bolt",
    toolCount: 1,
  };
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: { bots: [scout(home.id), worker], connectors: [] },
    botProjectChats: true,
    projectRepairs: true,
  });
  using _feed = answerRpc(WS_METHODS.repairFeed, () => Stream.make([]));
  const actions: RepairAction[] = [];
  using _submit = answerRpc(WS_METHODS.repairAction, (input: RepairAction) => {
    actions.push(input);
    return Effect.succeed({ id: "0b2a4104-14e9-481a-8fb3-18b7de070a01" });
  });
  drafts.setPrompt(scopeThreadRef(ENVIRONMENT_ID, home.id), "My private notes");
  await using _app = await renderApp(homePath);
  await revealNarrowTools();
  await page.getByRole("menuitem", { name: "Routine" }).click();
  await page.getByRole("menuitem", { name: "Fix a project" }).click();
  const report = page.getByRole("textbox", { name: "Bug report" });
  const review = page.getByRole("button", { name: "Review request" });
  await expect.element(report).toHaveValue("My private notes");
  await expect.element(review).toBeDisabled();
  await report.fill("Show the cart total");
  await page.getByRole("combobox", { name: "Coding agent" }).click();
  await page.getByRole("option", { name: "Bolt" }).click();
  await expect.element(page.getByText("Connected apps are off for this task.")).toBeVisible();
  await page.getByRole("combobox", { name: "Target project" }).click();
  await page.getByRole("option", { name: "render", exact: true }).click();
  await expect.element(review).toBeEnabled();
  await page.getByRole("checkbox", { name: "Check a file" }).click();
  await expect.element(review).toBeDisabled();
  const path = page.getByRole("textbox", { name: "File path" });
  await path.fill("../cart.ts");
  await page.getByRole("textbox", { name: "Exact text" }).fill("total = 50");
  await expect.element(review).toBeDisabled();
  await path.fill("src/cart.ts");
  await expect.element(review).toBeEnabled();
  await review.click();
  await expect.element(report).not.toBeInTheDocument();
  expect(actions).toEqual([
    {
      action: "propose",
      request: {
        task: "Show the cart total",
        projectId: PROJECT_ID,
        modelSelection: home.modelSelection,
        worker: { id: worker.id, revision: worker.revision },
        origin: { kind: "home", id: BOT_ID, revision: 1 },
        screenshot: null,
        check: { path: "src/cart.ts", expectation: "contains", text: "total = 50" },
      },
    },
  ]);
  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("My private notes");
});

it("shows a worker question even before the first Home message without subscribing to each bot", async () => {
  using _environment = installFakeEnvironment([projectWork], {
    bots: {
      bots: [
        { ...scout(null), repair: { status: "waiting", updatedAt: "2026-12-27T00:00:00.000Z" } },
      ],
      connectors: [],
    },
    projectRepairs: true,
    privateFixes: false,
  });
  let opened = 0;
  using _feed = answerRpc(WS_METHODS.repairFeed, () => {
    opened++;
    return Stream.never;
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  const bots = page.getByTestId("sidebar-bots");
  const toggle = bots.getByRole("button", { name: "Bots", exact: true });
  await expect.element(bots.getByText("Waiting for you")).toBeVisible();
  await toggle.click();
  await expect.element(toggle).toHaveAccessibleDescription("Needs you");
  await toggle.click();
  expect(opened).toBe(0);
});

const dailyCheck: ProjectWatch = {
  id: "7692e046-fe38-479c-8ab7-5f76440bbf08",
  revision: 1,
  owner: { kind: "home", id: BOT_ID, revision: 1 },
  state: "review",
  activeSince: "2026-12-28T10:00:00.000Z",
  reviewUntil: "2099-01-01T00:00:00.000Z",
  expiresAt: "2099-01-08T00:00:00.000Z",
  timeZone: "America/Vancouver",
  projectId: PROJECT_ID,
  projectTitle: "Storefront",
  workspaceRoot: "/projects/storefront",
  check: { path: "src/cart.ts", expectation: "contains", text: "total = 50" },
};

it("reviews one project in Home and acts only on the displayed daily check revision", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    projectWatches: true,
  });
  let show = (_: ProjectWatchSnapshot) => {};
  using _feed = answerRpc(WS_METHODS.watchProject, () =>
    Stream.callback<ProjectWatchSnapshot>((queue) =>
      Effect.sync(() => {
        show = (next) => void Queue.offerUnsafe(queue, next);
        show({ kind: "empty" });
      }),
    ),
  );
  const calls: ProjectWatchAction[] = [];
  using _command = answerRpc(WS_METHODS.watchProjectAction, (input: ProjectWatchAction) => {
    calls.push(input);
    return Effect.void;
  });
  await using _app = await renderApp(homePath);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await revealNarrowTools();
  await button("Daily check").click();
  const panel = page.getByRole("region", { name: "Daily check" });
  await expect.element(button("Review daily check")).toBeDisabled();
  await page.getByRole("combobox", { name: "Target project" }).click();
  await page.getByRole("option", { name: "render", exact: true }).click();
  await page.getByRole("checkbox", { name: "Check a file" }).click();
  await expect.element(button("Review daily check")).toBeDisabled();
  await page.getByRole("textbox", { name: "File path" }).fill("src/cart.ts");
  await page.getByRole("textbox", { name: "Exact text" }).fill("total = 50");
  expect(calls).toEqual([]);
  await button("Review daily check").click();
  expect(calls).toEqual([
    {
      action: "review",
      owner: dailyCheck.owner,
      projectId: PROJECT_ID,
      timeZone: expect.any(String),
      check: dailyCheck.check,
    },
  ]);
  const state = (revision: number, state: ProjectWatch["state"]) =>
    act(async () =>
      show({
        kind: "watch",
        plan: { ...dailyCheck, state, revision, nextReportAt: "2099-01-02T08:00:00.000Z" },
        report: null,
      }),
    );
  await state(1, "review");
  await expect.element(button("Start daily check")).toBeEnabled();
  const el = panel.element();
  expect(el.textContent).toContain(dailyCheck.workspaceRoot);
  expect(el.textContent).toContain(dailyCheck.timeZone);
  expect(el.textContent).toContain("20 seconds");
  expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1);
  await button("Start daily check").click();
  expect(el.textContent).not.toContain("Next report");
  await state(2, "active");
  expect(el.textContent).toContain("Next report");
  await button("Pause").click();
  await state(3, "paused");
  expect(el.textContent).not.toContain("Next report");
  await button("Resume").click();
  await state(4, "active");
  await act(async () =>
    show({ kind: "ended", id: dailyCheck.id, revision: 5, reason: "unavailable" }),
  );
  await expect.element(button("Dismiss")).toBeVisible();
  expect(panel.element().textContent).not.toContain(dailyCheck.workspaceRoot);
  await expect.element(button("Pause")).not.toBeInTheDocument();
  await button("Dismiss").click();
  expect(calls.slice(1)).toEqual(
    ["confirm", "pause", "resume", "revoke"].map((action, i) => ({
      action,
      id: dailyCheck.id,
      revision: i === 3 ? 5 : i + 1,
    })),
  );
  expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);
});

const dailyReport = {
  kind: "watch",
  plan: { ...dailyCheck, state: "active", revision: 2 },
  report: {
    deliveredAt: "2026-03-17T15:00:00.000Z",
    day: "2026-03-17",
    activity: { working: 0, total: 1, items: [{ threadId: projectWork.id, reason: "question" }] },
    file: { passed: false, revision: "a".repeat(40), checkedAt: "2026-03-17T14:30:00.000Z" },
  },
} as const satisfies ProjectWatchSnapshot;

it("anchors the daily report before a later Home exchange and follows the right project thread", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    projectWatches: true,
  });
  using _feed = answerRpc(WS_METHODS.watchProject, () => Stream.make(dailyReport));
  await using app = await renderApp(homePath);
  const report = page.getByRole("region", { name: "Daily report" });
  await expect.element(report).toBeVisible();
  const source = report.getByRole("button", { name: /Review the sidebar changes.*Question/ });
  await expect.element(source).toBeEnabled();
  expect(report.element().textContent).toContain("File check failed");
  const follow = page.getByText("Answer 0 for bot-home.");
  await expect.element(follow).toBeVisible();
  expect(
    report.element().compareDocumentPosition(follow.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(isThreadSubscribed(projectWork.id)).toBe(false);
  await source.click();
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${projectWork.id}`),
  );
  await expect.element(report).not.toBeInTheDocument();
});

it("hands a failed daily check to review without copying a private Home draft or starting a worker", async () => {
  const drafts = useComposerDraftStore.getState();
  using _restore = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
  const ref = scopeThreadRef(ENVIRONMENT_ID, home.id);
  drafts.setPrompt(ref, "Private meeting notes");
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    projectWatches: true,
    projectRepairs: true,
  });
  let show = (_: ProjectWatchSnapshot) => {};
  using _feed = answerRpc(WS_METHODS.watchProject, () =>
    Stream.callback<ProjectWatchSnapshot>((queue) =>
      Effect.sync(() => {
        show = (next) => void Queue.offerUnsafe(queue, next);
        show(dailyReport);
      }),
    ),
  );
  using _jobs = answerRpc(WS_METHODS.repairFeed, () => Stream.make([]));
  const cleared: ProjectWatchAction[] = [];
  using _clear = answerRpc(WS_METHODS.watchProjectAction, (input: ProjectWatchAction) => {
    cleared.push(input);
    show({ kind: "watch", plan: dailyReport.plan, report: null });
    return Effect.void;
  });
  const calls: RepairAction[] = [];
  using _submit = answerRpc(WS_METHODS.repairAction, (input: RepairAction) => {
    calls.push(input);
    return Effect.succeed({ id: "0b2a4104-14e9-481a-8fb3-18b7de070a01" });
  });
  await using _app = await renderApp(homePath);
  await page.getByRole("button", { name: "Prepare repair request" }).click();
  const task = page.getByRole("textbox", { name: "Bug report" });
  const review = page.getByRole("button", { name: "Review request" });
  await expect.element(task).toHaveValue("");
  await expect.element(review).toBeDisabled();
  await expect.element(page.getByRole("combobox", { name: "Target project" })).toBeDisabled();
  const file = page.getByRole("textbox", { name: "File path" });
  await expect.element(file).toHaveValue("src/cart.ts");
  await expect.element(page.getByRole("textbox", { name: "Exact text" })).toHaveValue("total = 50");
  await task.fill("Fix the total");
  await expect.element(review).toBeEnabled();
  expect(calls).toEqual([]);
  await page.getByRole("button", { name: "Dismiss report" }).click();
  expect(cleared).toEqual([
    {
      action: "dismiss",
      id: dailyReport.plan.id,
      revision: dailyReport.plan.revision,
      deliveredAt: dailyReport.report.deliveredAt,
    },
  ]);
  await expect.element(file).not.toBeInTheDocument();
  await expect.element(review).not.toBeInTheDocument();
  await expect.element(page.getByRole("region", { name: "Daily report" })).not.toBeInTheDocument();
  await expect
    .element(page.getByTestId("composer-editor"))
    .toHaveTextContent("Private meeting notes");
  expect(calls).toEqual([]);
});

it("shows a daily cue on collapsed Bots without opening a feed or hiding worker approvals", async () => {
  using _environment = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    projectWatches: true,
    projectRepairs: true,
  });
  const dailyCheck = { status: "dailyAttention", updatedAt: "2026-12-29T08:00:00.000Z" } as const;
  const bot = { ...scout(home.id), dailyCheck };
  let show = (_: BotSummary) => {};
  using _bots = answerRpc(WS_METHODS.botsSubscribe, () =>
    Stream.callback<BotDirectory>((queue) =>
      Effect.sync(() => {
        show = (next) => void Queue.offerUnsafe(queue, { bots: [next], connectors: [] });
        show(bot);
      }),
    ),
  );
  let opened = 0;
  using _feed = answerRpc(WS_METHODS.watchProject, () => {
    opened++;
    return Stream.never;
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`, {
    boringSidebarEnabled: false,
  });
  const bots = page.getByTestId("sidebar-bots");
  const toggle = bots.getByRole("button", { name: "Bots", exact: true });
  await expect.element(bots.getByText("Check daily report")).toBeVisible();
  await toggle.click();
  await expect.element(toggle).toHaveAccessibleDescription("Needs you");
  await toggle.click();
  await act(async () =>
    show({ ...bot, repair: { status: "approval", updatedAt: "2026-12-28T07:58:00.000Z" } }),
  );
  await expect.element(bots.getByText("Waiting for approval")).toBeVisible();
  await act(async () => show({ ...bot, dailyCheck: { ...dailyCheck, status: "dailyPaused" } }));
  await expect.element(bots.getByText("Daily check paused")).toBeVisible();
  await toggle.click();
  await expect.element(bots.getByRole("img", { name: "Needs you" })).not.toBeInTheDocument();
  expect(opened).toBe(0);
});

it.each(["bot", "coding"] as const)(
  "asks only the private team of the active %s without copying the chat draft",
  async (kind) => {
    const drafts = useComposerDraftStore.getState();
    using _drafts = { [Symbol.dispose]: () => useComposerDraftStore.setState(drafts, true) };
    const personal = kind === "bot";
    const lead = { ...scout(personal ? home.id : null), kind, name: personal ? "Loopy" : "Bolt" };
    const member = {
      ...scout(null),
      kind: "coding" as const,
      id: "5eaa16c9-aa62-4918-8352-248e53024fe7",
      name: "Scout",
      membership: { leadId: lead.id, role: "Testing" },
    };
    const echo = {
      ...member,
      id: "ba062440-ac81-4dfe-a23c-d0a691c60cf7",
      kind: "bot" as const,
      name: "Echo",
    };
    using _environment = installFakeEnvironment([home, projectWork], {
      bots: {
        bots: [lead],
        connectors: [],
        teammates: [
          member,
          echo,
          {
            ...echo,
            name: "Other",
            id: "d84d35ce-5d01-4413-8030-ec40dd576f22",
            membership: { leadId: member.id, role: "Writing" },
          },
        ],
      },
      botProjectChats: true,
      botTeams: true,
      botTeamRequests: true,
    });
    const reads: unknown[] = [];
    using _feed = answerRpc(WS_METHODS.botsTeamFeed, (input) => {
      reads.push(input);
      return Stream.make([]);
    });
    const path = personal ? homePath : `/${ENVIRONMENT_ID}/${projectWork.id}`;
    await using app = await renderApp(path);
    const editor = page.getByTestId("composer-editor");
    await editor.click();
    await userEvent.keyboard("This stays here");
    await vi.waitFor(() =>
      expect(reads).toContainEqual({ leadId: lead.id, threadId: personal ? null : projectWork.id }),
    );
    if (personal) {
      await revealHomeTools();
      await page.getByRole("menuitem", { name: "Ask the team" }).click();
    } else {
      await page.getByRole("button", { name: "Team", exact: true }).click();
      await page.getByRole("button", { name: "Ask the team" }).click();
    }
    const dialog = page.getByRole("dialog", { name: `Ask ${lead.name}’s team` });
    await expect
      .element(dialog.getByRole("textbox", { name: "Assignment for Scout" }))
      .toBeVisible();
    await expect
      .element(dialog.getByRole("textbox", { name: "Assignment for Echo" }))
      .toBeVisible();
    expect([...dialog.element().querySelectorAll("textarea")].map((input) => input.value)).toEqual([
      "",
      "",
    ]);
    expect(dialog.element().textContent).not.toContain("Other");
    expect(dialog.element().querySelector("[role=combobox]") !== null).toBe(personal);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(editor.element().textContent).toContain("This stays here");
    expect(app.router.state.location.pathname).toBe(path);
  },
);

it("keeps mixed work in its conversation and hides the open side panel result as access changes", async () => {
  const lead = {
    ...scout(home.id),
    kind: "bot" as const,
    name: "Loopy",
    teamProgress: [
      { phase: "running" as const, count: 2, threadId: null, createdAt: teamJob.createdAt },
    ],
  };
  const teammates = [testScout, testEcho].map(({ id, kind, name, role }) => ({
    ...scout(null),
    id,
    kind,
    name,
    membership: { leadId: lead.id, role },
  }));
  using _env = installFakeEnvironment([home, projectWork], {
    bots: { bots: [lead], teammates, connectors: [] },
    botProjectChats: true,
    botTeams: true,
    botTeamRequests: true,
    botTeamQuestions: true,
  });
  const questions: TeamQuestion[] = [];
  let emit = (_: readonly TeamExchange[] | null) => {};
  using _sideFeed = answerRpc(WS_METHODS.botsTeamQuestions, () =>
    Stream.callback<readonly TeamExchange[] | null>((queue) =>
      Effect.sync(() => {
        emit = (rows) => void Queue.offerUnsafe(queue, rows);
        emit([]);
      }),
    ),
  );
  using _ask = answerRpc(WS_METHODS.botsTeamQuestion, (input: TeamQuestion) => {
    questions.push(input);
    emit([
      { ...input, status: "answered", sentAt: teamJob.createdAt, answer: "Only Scout knows." },
    ]);
    return Effect.succeed({ id: input.id });
  });
  let show = (_: TeamItem) => {};
  using _feed = answerRpc(WS_METHODS.botsTeamFeed, () =>
    Stream.callback<readonly TeamItem[]>((queue) =>
      Effect.sync(() => {
        show = (next) => void Queue.offerUnsafe(queue, [next]);
        show(teamJob);
      }),
    ),
  );
  const actions: TeamAction[] = [];
  const id = teamJob.request.id;
  using _submit = answerRpc(WS_METHODS.botsTeamAction, (input: TeamAction) => {
    actions.push(input);
    return Effect.succeed({ id });
  });
  await using app = await renderApp(homePath);
  await expect
    .element(page.getByTestId("sidebar-bots").getByText("2 teammates working"))
    .toBeVisible();
  const open = page.getByRole("button", { name: /Open side chat · Scout/ });
  await expect.element(open).toBeVisible();
  await page.getByRole("button", { name: /Stop · Echo/ }).click();
  await vi.waitFor(() => expect(actions).toEqual([{ action: "stop", id, memberId: testEcho.id }]));
  await page.getByRole("button", { name: "Stop generation" }).click();
  await vi.waitFor(() => expect(actions).toHaveLength(2));
  expect(actions[1]).toEqual({ action: "stop", id });
  await open.click();
  const panel = page.getByRole("complementary", { name: "Side chat with Scout" });
  await expect.element(panel.getByText("Check expired invites").last()).toBeVisible();
  const input = panel.getByRole("textbox", { name: "Side message to Scout" });
  await expect.element(panel.getByRole("button", { name: "What did you find?" })).toBeVisible();
  await panel.getByRole("button", { name: /Loopy gets the result/ }).click();
  await expect.element(panel.getByText(/Local gets the brief\./)).toBeVisible();
  await panel.getByRole("button", { name: /Loopy gets the result/ }).click();
  await input.fill("What should I test?");
  await panel.getByRole("button", { name: "Side chats", exact: true }).click();
  await page.getByRole("menuitem", { name: "Echo" }).click();
  const echo = page.getByRole("textbox", { name: "Side message to Echo" });
  await expect.element(echo).toHaveValue("");
  await echo.fill("Private draft");
  await page.getByRole("button", { name: "Side chats", exact: true }).click();
  await page.getByRole("menuitem", { name: "Scout" }).click();
  await expect.element(input).toHaveValue("What should I test?");
  await act(() =>
    show({
      ...teamJob,
      phase: "completed",
      review: "The invite path was checked.",
      steps: teamJob.steps.map((step) => ({
        ...step,
        phase: "completed",
        result: step.memberId === testScout.id ? "Private result" : "Other result",
      })),
    }),
  );
  await expect.element(panel.getByText("Private result")).toBeVisible();
  expect(panel.element().textContent).not.toContain("Other result");
  await input.click();
  await userEvent.keyboard("{Enter}");
  await expect.element(panel.getByText("Only Scout knows.")).toBeVisible();
  await expect.element(input).toHaveValue("");
  const target = { jobId: id, memberId: testScout.id, fingerprint: teamJob.plan.fingerprint };
  expect(questions).toMatchObject([{ target, text: "What should I test?", includeResult: false }]);
  await input.fill("Explain your result.");
  await panel.getByRole("button", { name: "Send message" }).click();
  await vi.waitFor(() =>
    expect(questions[1]).toMatchObject({
      target,
      text: "Explain your result.",
      includeResult: true,
    }),
  );
  await panel.getByRole("button", { name: "Share with Loopy" }).click();
  const preview = page.getByRole("dialog", { name: "Share with Loopy" });
  await expect.element(preview.getByRole("textbox")).toHaveValue("Only Scout knows.");
  await preview.getByRole("textbox").fill("Share the fallback only.");
  expect(actions).toHaveLength(2);
  await preview.getByRole("button", { name: "Share message" }).click();
  await vi.waitFor(() =>
    expect(actions[2]).toEqual({
      action: "share",
      id: questions[1]!.id,
      target,
      text: "Share the fallback only.",
    }),
  );
  await act(() =>
    show({
      ...teamJob,
      phase: "completed",
      review: "The invite path was checked.",
      excerpts: [
        {
          id: questions[1]!.id,
          memberId: testScout.id,
          sharedAt: teamJob.createdAt,
          edited: true,
          text: "Share the fallback only.",
        },
      ],
    }),
  );
  await expect.element(panel.getByText("Shared with Loopy")).toBeVisible();
  await expect.element(page.getByText("Share the fallback only.")).toBeVisible();
  await expect.element(page.getByText("Shared from Scout · edited by you")).toBeVisible();
  await act(() => emit(null));
  await expect.element(input).not.toBeInTheDocument();
  await expect.element(page.getByText("Only Scout knows.")).not.toBeInTheDocument();
  await act(() => show({ phase: "restricted", id, active: true, createdAt: teamJob.createdAt }));
  await expect.element(panel).not.toBeInTheDocument();
  await expect.element(page.getByText("Private result")).not.toBeInTheDocument();
  await expect.element(page.getByText("The invite path was checked.")).not.toBeInTheDocument();
  await expect.element(page.getByText("Share the fallback only.")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Stop all" }).click();
  await vi.waitFor(() => expect(actions).toHaveLength(4));
  expect(actions.at(-1)).toEqual({ action: "stop", id });
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("marks only the coding chat with active teammates", async () => {
  const second = {
    ...threadWithHistory("separate", 1),
    bot: projectWork.bot!,
    title: "Separate request",
  };
  const lead = {
    ...scout(null),
    kind: "coding" as const,
    name: "Bolt",
    teamProgress: [
      { phase: "running" as const, count: 2, threadId: second.id, createdAt: teamJob.createdAt },
    ],
  };
  using _environment = installFakeEnvironment([projectWork, second], {
    bots: { bots: [lead], connectors: [] },
    botProjectChats: true,
  });
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  const sidebar = page.getByTestId("sidebar-bots");
  await expect.element(sidebar.getByText("Separate request")).toBeVisible();
  const isWorking = (title: string) =>
    !!sidebar
      .getByText(title)
      .element()
      .closest("button")
      ?.querySelector('[data-chat-status="working"]');
  expect(isWorking(second.title)).toBe(true);
  expect(isWorking("Review the sidebar changes")).toBe(false);
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${projectWork.id}`);
});

it("shows a private team draft in Activity before the first Home message", async () => {
  const lead: BotSummary = {
    ...scout(null),
    kind: "bot",
    name: "Loopy",
    teamProgress: [
      {
        phase: "completed",
        reviewDraft: true,
        count: 2,
        threadId: null,
        createdAt: teamJob.createdAt,
      },
    ],
  };
  using _env = installFakeEnvironment([projectWork], {
    bots: { bots: [lead], connectors: [] },
    botProjectChats: true,
    botTeams: true,
    botTeamRequests: true,
    botTeamReplies: true,
  });
  await using app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  const activity = page.getByRole("button", { name: "Activity", exact: true });
  await expect.element(activity).toHaveTextContent("Activity1");
  await activity.click();
  const entry = page.getByRole("dialog").getByText("Review email", { exact: true });
  await expect.element(entry).toBeVisible();
  await entry.click();
  await vi.waitFor(() => expect(app.router.state.location.pathname).toMatch(/^\/draft\//));
  const draft = DraftId.make(app.router.state.location.pathname.split("/").at(-1)!);
  expect(useComposerDraftStore.getState().getDraftSession(draft)?.bot).toMatchObject({
    home: true,
    id: lead.id,
  });
});

it("keeps a Home team reply private and refuses to overwrite a newer edit from another device", async () => {
  const lead: BotSummary = {
    ...scout(home.id),
    kind: "bot",
    name: "Loopy",
    teamProgress: [
      {
        phase: "completed",
        reviewDraft: true,
        count: 2,
        threadId: null,
        createdAt: teamJob.createdAt,
      },
    ],
  };
  const agents = [
    {
      ...scout(null),
      id: "7f61d9ae-f81d-4d76-989a-3446c8e44e9d",
      name: "Bolt",
      kind: "coding" as const,
    },
  ];
  const teammates = [testScout, testEcho].map(({ id, name, kind, role }) => ({
    ...scout(null),
    id,
    name,
    kind,
    membership: { leadId: lead.id, role },
  }));
  using _env = installFakeEnvironment([home, projectWork], {
    bots: { bots: [lead, ...agents], teammates, connectors: [] },
    botProjectChats: true,
    botTeams: true,
    botTeamRequests: true,
    botTeamReplies: true,
    projectRepairs: true,
  });
  using _repairs = answerRpc(WS_METHODS.repairFeed, () => Stream.make([]));
  let show = (_: TeamItem) => {};
  const done = {
    ...teamJob,
    phase: "completed" as const,
    review: "Both finished.",
    steps: teamJob.steps.map((step) => ({
      ...step,
      phase: "completed" as const,
      result: step.memberId === testEcho.id ? "Thanks for the report." : "Read-only evidence.",
    })),
  };
  using _feed = answerRpc(WS_METHODS.botsTeamFeed, () =>
    Stream.callback<readonly TeamItem[]>((queue) =>
      Effect.sync(() => {
        show = (value) => void Queue.offerUnsafe(queue, [value]);
        show(done);
      }),
    ),
  );
  const actions: TeamAction[] = [];
  using _submit = answerRpc(WS_METHODS.botsTeamAction, (input: TeamAction) => {
    actions.push(input);
    return Effect.succeed({ id: teamJob.request.id });
  });
  await using app = await renderApp(homePath);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Ask the team").click();
  await expect.element(page.getByRole("dialog").getByText("Echo", { exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await button("Ask a coding agent").click();
  const handoff = page.getByRole("dialog", { name: "Ask a coding agent" });
  await expect
    .element(handoff.getByRole("textbox", { name: "Task", exact: true }))
    .toHaveValue("Check expired invites");
  expect(handoff.element().textContent).not.toContain("Thanks for the report.");
  await userEvent.keyboard("{Escape}");
  expect(actions).toHaveLength(0);
  await button("Draft a reply").click();
  const base = { action: "reply", id: teamJob.request.id, fingerprint: teamJob.plan.fingerprint };
  await vi.waitFor(() =>
    expect(actions).toEqual([
      { ...base, revision: 0, change: { type: "save", text: "Thanks for the report." } },
    ]),
  );
  const saved = {
    ...done,
    replyDraft: { revision: 1, discarded: false, text: "Thanks for the report." },
  };
  await act(() => show(saved));
  await expect.element(page.getByText("Private draft")).toBeVisible();
  const sidebar = page.getByTestId("sidebar-bots");
  await expect.element(sidebar.getByText("Review email")).toBeVisible();
  await expect
    .element(sidebar.getByRole("img", { name: "Review email" }))
    .toHaveAttribute("data-chat-status", "attention");
  await expect.element(button("Activity")).toHaveTextContent("Activity1");
  await button("Activity").click();
  await expect.element(page.getByRole("dialog").getByText(/Review email/)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await button("Edit").click();
  const edit = page.getByRole("dialog", { name: "Edit reply" });
  await expect.element(edit.getByText("Loopy · Snoodle")).toBeVisible();
  await expect
    .element(edit.getByText("This draft stays in Loopy. Saving won’t send it."))
    .toBeVisible();
  await edit.getByRole("textbox").fill("My local edit.");
  const newer = {
    ...done,
    replyDraft: { revision: 2, discarded: false, text: "Edited on my phone." },
  };
  await act(() => show(newer));
  await expect.element(edit.getByRole("button", { name: "Save draft" })).toBeDisabled();
  await expect.element(edit.getByRole("textbox")).toHaveValue("My local edit.");
  await edit.getByRole("button", { name: "Cancel" }).click();
  await button("Discard").click();
  await vi.waitFor(() =>
    expect(actions[1]).toEqual({ ...base, revision: 2, change: { type: "discard" } }),
  );
  await act(() =>
    show({ ...done, replyDraft: { ...newer.replyDraft, revision: 3, discarded: true } }),
  );
  await expect.element(page.getByText("Edited on my phone.")).not.toBeInTheDocument();
  const restore = button("Restore draft");
  await expect.element(restore).toBeVisible();
  const restoreBox = restore.element().getBoundingClientRect();
  const codingBox = button("Ask a coding agent").element().getBoundingClientRect();
  expect(codingBox.top).toBeLessThan(restoreBox.bottom);
  expect(codingBox.left).toBeGreaterThan(restoreBox.right);
  expect(Number(getComputedStyle(restore.element()).fontWeight)).toBeGreaterThan(500);
  await restore.click();
  await vi.waitFor(() =>
    expect(actions[2]).toEqual({ ...base, revision: 3, change: { type: "restore" } }),
  );
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("links each project procedure to the three source chats and locks scope while editing", async () => {
  const lead = { ...scout(null), kind: "coding" as const, pending: 1 };
  using _env = installFakeEnvironment([projectWork], {
    bots: { bots: [lead], connectors: [] },
    botProjectChats: true,
    botMemorySearch: true,
  });
  const pass = (index: number) => ({
    threadId: ThreadId.make("practice-" + index),
    runId: RunId.make("test-" + index),
    passedAt: "2026-12-31T08:00:00Z",
    tests: index,
  });
  const note = {
    id: "4eeb06b0-d3c8-4f0f-8b9f-1fdf0b6fe241",
    version: "76cb1a20-4c91-41be-8248-149838501fc4",
    text: "Run the affected tests.",
    status: "suggested" as const,
    projectId: PROJECT_ID,
    sourceThreadId: pass(3).threadId,
    updatedAt: pass(3).passedAt,
    use: "always" as const,
    procedure: { runner: "Vitest", evidence: [pass(3), pass(2), pass(1)] } as const,
  };
  using _read = answerRpc(WS_METHODS.botsGet, () =>
    Effect.succeed({ ...lead, soul: "QA", grants: [], notes: [note], memoryMode: "ask" as const }),
  );
  using _turn = answerRpc(WS_METHODS.botsLastTurn, () => Effect.succeed(null));
  const writes: BotWrite[] = [];
  using _write = answerRpc(WS_METHODS.botsWrite, (input: BotWrite) => {
    writes.push(input);
    return Effect.succeed({ id: lead.id, revision: lead.revision + 1 });
  });
  await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
  await act(() =>
    openBotPanel({
      environmentId: ENVIRONMENT_ID,
      botId: lead.id,
      threadId: projectWork.id,
      tab: "memory",
    }),
  );
  const panel = page.getByRole("dialog");
  await expect.element(page.getByRole("dialog", { name: "Memory · Jira Scout" })).toBeVisible();
  await expect.element(panel.getByRole("group", { name: "Bot settings" })).not.toBeInTheDocument();
  await expect.element(panel.getByRole("heading", { name: "Saved notes" })).not.toBeInTheDocument();
  await expect.element(panel.getByRole("button", { name: "Add note" })).toBeVisible();
  await panel.getByText("Vitest reported passing tests in three chats").click();
  for (const index of [1, 2, 3]) {
    await expect
      .element(
        panel.getByRole("link", {
          name: new RegExp("Chat " + (4 - index) + " · " + index + " passed"),
        }),
      )
      .toHaveAttribute("href", `/${ENVIRONMENT_ID}/practice-${index}`);
  }
  await panel.getByRole("button", { name: "Edit", exact: true }).click();
  await expect.element(page.getByRole("dialog", { name: "Edit memory" })).toBeVisible();
  await expect.element(panel.getByRole("combobox", { name: "Memory scope" })).toBeDisabled();
  const text = "Check changed views with Vitest.";
  await panel.getByRole("textbox", { name: "What should Jira Scout remember?" }).fill(text);
  expect(writes).toHaveLength(0);
  await panel.getByRole("button", { name: "Save memory", exact: true }).click();
  await vi.waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({
    type: "memory",
    change: {
      version: note.version,
      projectId: PROJECT_ID,
      action: "remember",
      text,
      use: "always",
    },
  });
  expect(writes[0]).not.toHaveProperty("change.procedure");
  await act(() => openBotPanel(null));
});

it("names the granted accounts and limits Gmail to what this host supports", async () => {
  using _environment = installFakeEnvironment([home], {
    bots: directory(home.id),
    botProjectChats: true,
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
    botReviewedMail: false,
  });
  const mail = {
    key: "mail-one",
    account: "maya@example.invalid",
    label: "Gmail",
    kind: "mail" as const,
    sample: false,
    revision: 1,
    botIds: [BOT_ID],
  };
  using _read = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.make({
      version: "samples",
      unavailable: false,
      google: { version: "one", unavailable: false },
      sources: [
        { ...mail, mail: [{ id: BOT_ID, saveDraft: true, send: true }] },
        {
          ...mail,
          key: "cal",
          kind: "calendar" as const,
          account: "work@example.invalid",
          label: "Google Calendar",
        },
        { ...mail, key: "private", account: "other@example.invalid", botIds: ["someone-else"] },
      ],
    }),
  );
  await using app = await renderApp(homePath);
  await page.getByRole("button", { name: "Manage apps" }).click();
  const catalog = page.getByRole("dialog", { name: "Connect apps" });
  const gmail = catalog.getByRole("button", { name: /Gmail/ });
  await expect.element(gmail.getByText("Read only")).toBeVisible();
  await expect.element(gmail.getByText("maya@example.invalid")).toBeVisible();
  await expect
    .element(gmail)
    .toHaveAttribute("aria-description", "maya@example.invalid · Read only");
  await expect
    .element(
      catalog.getByRole("button", { name: /Google Calendar/ }).getByText("work@example.invalid"),
    )
    .toBeVisible();
  await expect.element(catalog.getByText("other@example.invalid")).not.toBeInTheDocument();
  await expect.element(catalog.getByText(/Ask before writing/)).not.toBeInTheDocument();
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("checks Gmail capabilities and changes only the selected bot’s draft and send access", async () => {
  using _environment = installFakeEnvironment([home], {
    bots: directory(home.id),
    botProjectChats: true,
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
    botReviewedMail: true,
  });
  const account = { key: "mail-one", account: "me@example.invalid" };
  const writes: BriefGoogleInput[] = [];
  const state: BriefAccess = {
    version: "samples",
    google: { version: "one", unavailable: false },
    unavailable: false,
    sources: [
      {
        ...account,
        revision: 1,
        kind: "mail" as const,
        sample: false,
        label: "Gmail",
        botIds: [BOT_ID],
        mail: [{ id: BOT_ID, saveDraft: true, send: false }],
      },
    ],
  };
  let checked = (_: BriefAccess) => {};
  using _read = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.callback<BriefAccess>((queue) =>
      Effect.sync(() => {
        checked = (value) => void Queue.offerUnsafe(queue, value);
        checked(state);
      }),
    ),
  );
  using _google = answerRpc(WS_METHODS.botsBriefGoogle, (input: BriefGoogleInput) => {
    writes.push(input);
    return Effect.succeed([
      {
        kind: "mail" as const,
        issue: null,
        found: { ...account, mail: { saveDraft: true, send: true } },
      },
    ]);
  });
  await using app = await renderApp(homePath);
  await expect
    .element(page.getByTestId("sidebar-bots").getByText("Jira Scout", { exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Apps for Jira Scout" }).click();
  const catalog = page.getByRole("dialog", { name: "Connect apps" });
  const gmail = catalog.getByRole("button", { name: /Gmail/ });
  await expect.element(gmail.getByText("Read · Ask before writing", { exact: true })).toBeVisible();
  const limited = { key: account.key, denied: false, mail: { saveDraft: false, send: true } };
  const status = (check: typeof limited | { key: string; denied: true }) =>
    act(() => checked({ ...state, google: { ...state.google!, checks: [check] } }));
  await status(limited);
  await expect.element(gmail.getByText("Read only")).toBeVisible();
  await status({ key: account.key, denied: true });
  await expect.element(gmail.getByText("Access denied")).toBeVisible();
  await gmail.click();
  const blocked = page.getByRole("dialog", { name: "App access" });
  await expect.element(blocked.getByText(account.account)).toBeVisible();
  await expect.element(blocked.getByRole("switch")).not.toBeInTheDocument();
  await expect
    .element(blocked.getByRole("button", { name: "Remove access for Jira Scout" }))
    .toBeEnabled();
  await expect.element(blocked.getByRole("button", { name: "Check Google access" })).toBeEnabled();
  await blocked.getByRole("button", { name: "Back" }).click();
  await act(() => checked(state));
  await expect.element(gmail.getByText("Read · Ask before writing", { exact: true })).toBeVisible();
  await gmail.click();
  const access = page.getByRole("dialog", { name: "App access" });
  const save = access.getByRole("switch", { name: "Save drafts in Gmail" });
  const send = access.getByRole("switch", { name: "Send email" });
  await expect.element(save).toBeChecked();
  await expect.element(send).toBeDisabled();
  expect(writes).toEqual([]);
  await access.getByRole("button", { name: "Check Google access", exact: true }).click();
  await expect.element(send).toBeEnabled();
  await send.click();
  await save.click();
  expect(writes).toEqual([{ action: "check", kind: "mail" }]);
  await access.getByRole("button", { name: "Save access" }).click();
  await expect.element(catalog).toBeVisible();
  expect(writes.at(-1)).toEqual({
    action: "connect",
    keys: ["mail-one"],
    grant: { id: BOT_ID, revision: 1, version: "one", mail: { saveDraft: false, send: true } },
  });
  expect(app.router.state.location.pathname).toBe(homePath);
});

it("reviews a team email in chat and requires new consent after a grant change", async () => {
  const lead: BotSummary = {
    ...scout(home.id),
    kind: "bot",
    name: "Loopy",
    teamProgress: [
      {
        phase: "completed",
        reviewDraft: true,
        count: 2,
        threadId: null,
        createdAt: teamJob.createdAt,
      },
    ],
  };
  const teammates = [testScout, testEcho].map(({ id, name, kind, role }) => ({
    ...scout(null),
    id,
    name,
    kind,
    membership: { leadId: lead.id, role },
  }));
  using _env = installFakeEnvironment([home], {
    bots: { bots: [lead], teammates, connectors: [] },
    botProjectChats: true,
    botTeams: true,
    botTeamRequests: true,
    botTeamReplies: true,
    botReviewedMail: true,
    botBrief: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
  });
  const envelope = {
    from: "ant@example.test",
    to: "sam@example.test",
    subject: "Invite",
    key: "mail-one",
    version: "one",
    operation: "send" as const,
  };
  const text = "Thanks for the heads-up, Sam.";
  const saved = {
    ...teamJob,
    phase: "completed" as const,
    review: "Ready.",
    replyDraft: { revision: 1, text, discarded: false },
  };
  let update = (_: TeamItem) => {};
  using _feed = answerRpc(WS_METHODS.botsTeamFeed, () =>
    Stream.callback<readonly TeamItem[]>((queue) =>
      Effect.sync(() => {
        update = (value) => void Queue.offerUnsafe(queue, [value]);
        update(saved);
      }),
    ),
  );
  let grant = (_: string) => {};
  using _access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.callback<BriefAccess>((queue) =>
      Effect.sync(() => {
        grant = (version) =>
          void Queue.offerUnsafe(queue, {
            version: "samples",
            unavailable: false,
            google: { version, unavailable: false },
            sources: [
              {
                key: envelope.key,
                account: envelope.from,
                label: "Gmail",
                kind: "mail",
                revision: 1,
                sample: false,
                botIds: [lead.id],
                mail: [{ id: lead.id, saveDraft: false, send: true }],
              },
            ],
          });
        grant("one");
      }),
    ),
  );
  const checks: BriefGoogleInput[] = [];
  using _google = answerRpc(WS_METHODS.botsBriefGoogle, (input: BriefGoogleInput) => {
    checks.push(input);
    const original = { key: envelope.key, account: envelope.from };
    const other = { key: "mail-two", account: "other@example.invalid" };
    return Effect.succeed([
      {
        kind: "mail" as const,
        issue: null,
        found: {
          ...(checks.length === 1 ? other : original),
          mail: { send: true, saveDraft: false },
        },
      },
    ]);
  });
  const actions: TeamAction[] = [];
  using _actions = answerRpc(WS_METHODS.botsTeamAction, (input: TeamAction) => {
    actions.push(input);
    if (input.action === "mail" && input.command === "confirm")
      return Effect.fail(new BotError({ code: "conflict", message: "Account changed." }));
    return Effect.succeed({ id: teamJob.request.id });
  });
  await using app = await renderApp(homePath);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Review email").click();
  const dialog = page.getByRole("dialog", { name: "Review email" });
  await dialog.getByRole("textbox", { name: "To", exact: true }).fill(envelope.to);
  await dialog.getByRole("textbox", { name: "Subject" }).fill(envelope.subject);
  await dialog.getByRole("button", { name: "Review email" }).click();
  const target = {
    action: "mail",
    id: teamJob.request.id,
    fingerprint: teamJob.plan.fingerprint,
    text,
  };
  await vi.waitFor(() =>
    expect(actions).toEqual([{ ...target, envelope, command: "review", revision: 1 }]),
  );
  const review = (version: string, revision: number) => ({
    ...saved,
    replyDraft: {
      ...saved.replyDraft,
      revision,
      mail: { state: "review" as const, envelope: { ...envelope, version } },
    },
  });
  await act(() => update(review("one", 2)));
  await expect.element(page.getByText("Send this reply?")).toBeVisible();
  await act(() => grant("two"));
  await expect.element(button("Send email")).not.toBeInTheDocument();
  await button("Check access").click();
  await expect
    .element(dialog.getByRole("textbox", { name: "To", exact: true }))
    .toHaveValue(envelope.to);
  await dialog.getByRole("button", { name: "Review email" }).click();
  await vi.waitFor(() =>
    expect(actions.at(-1)).toEqual({
      ...target,
      command: "review",
      envelope: { ...envelope, version: "two" },
      revision: 2,
    }),
  );
  await act(() => update(review("two", 3)));
  await button("Send email").click();
  await vi.waitFor(() =>
    expect(actions.at(-1)).toEqual({
      ...target,
      command: "confirm",
      envelope: { ...envelope, version: "two" },
      revision: 3,
    }),
  );
  await expect.element(button("Send email")).not.toBeInTheDocument();
  await button("Check access").click();
  const access = page.getByRole("dialog", { name: "App access" });
  await access.getByRole("button", { name: "Check Google access" }).click();
  await expect.element(access.getByText("other@example.invalid")).toBeVisible();
  await expect
    .element(access.getByRole("button", { name: "Review email" }))
    .not.toBeInTheDocument();
  await access.getByRole("button", { name: /other@example/ }).click();
  await access.getByRole("button", { name: "Review email" }).click();
  await expect
    .element(dialog.getByRole("textbox", { name: "To", exact: true }))
    .toHaveValue(envelope.to);
  expect(checks).toEqual(Array.from({ length: 2 }, () => ({ action: "check", kind: "mail" })));
  expect(actions).toHaveLength(3);
  await dialog.getByRole("button", { name: "Review email" }).click();
  await vi.waitFor(() =>
    expect(actions.at(-1)).toEqual({
      ...target,
      command: "review",
      envelope: { ...envelope, version: "two" },
      revision: 3,
    }),
  );
  await act(() => update(review("two", 4)));
  await expect.element(button("Send email")).toBeEnabled();
  expect(actions).toHaveLength(4);
  expect(app.router.state.location.pathname).toBe(homePath);
});

const weekdayPlan = {
  id: BOT_ID,
  revision: 1,
  timeZone: "UTC",
  state: "active",
  hour: 8,
  projectIds: [PROJECT_ID],
  sources: [],
  version: "7ade8ce9-1b62-45e1-985a-d891bbd542c1",
  nextAt: "2026-12-31T08:00:00.000Z",
} as const;

function weekdayFeed(initial: WeekdaySnapshot["brief"] = null) {
  let publish = (_: WeekdaySnapshot["brief"]) => {};
  const feed = answerRpc(WS_METHODS.botsWeekday, ({ id }: { id: string }) =>
    Stream.callback<WeekdaySnapshot>((queue) =>
      Effect.sync(() => {
        expect(id).toBe(BOT_ID);
        publish = (brief) => void Queue.offerUnsafe(queue, { timeZone: "UTC", brief });
        publish(initial);
      }),
    ),
  );
  return { ...feed, publish: (brief: WeekdaySnapshot["brief"]) => publish(brief) };
}

it("tracks weekday mornings on the selected bot as the host pauses or blocks a brief", async () => {
  using _env = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
    botWeekdayBrief: true,
    botProjectChats: true,
  });
  using _read = answerRpc(WS_METHODS.botsGet, () =>
    Effect.succeed({
      ...scout(home.id),
      soul: "Personal plans",
      memoryMode: "manual",
      notes: [],
      grants: [],
    }),
  );
  using feed = weekdayFeed();
  await using _app = await renderApp(homePath);
  await page.getByRole("button", { name: "Jira Scout details" }).click();
  const panel = page.getByRole("complementary", { name: "Jira Scout details" });
  const row = panel.getByRole("button", { name: /Morning brief/ });
  const status = (label: string) =>
    vi.waitFor(() => expect(row.element().textContent).toContain(label));
  await status("Off");
  for (const [state, label] of [
    ["active", "Weekdays at"],
    ["paused", "Paused"],
    ["blocked", "Review access"],
  ] as const) {
    await act(() => feed.publish({ plan: { ...weekdayPlan, state }, receipt: null }));
    await status(label);
  }
  await act(() => feed.publish(null));
  await status("Off");
  await page.viewport(760, 500);
  await expect.element(panel).toHaveAttribute("data-overlay", "true");
  const rail = document.querySelector<HTMLElement>("[data-app-sidebar]")!;
  expect(rail.inert).toBe(true);
  expect(panel.element().getBoundingClientRect().width).toBe(405);
  await row.click();
  const morning = page.getByRole("dialog", { name: "Morning brief" });
  await expect.element(morning.getByRole("switch", { name: "Weekday mornings" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(morning).not.toBeInTheDocument();
  await expect.element(row).toHaveFocus();
  expect(getComputedStyle(row.element()).outlineStyle).toBe("solid");
  const shade = document.elementFromPoint(55, 160)!;
  expect(shade).toHaveClass("messenger-inspector-shade");
  await userEvent.click(shade, { position: { x: 55, y: 160 } });
  await expect.element(panel).not.toBeInTheDocument();
  expect(rail.inert).toBe(false);
  expect(isThreadSubscribed(projectWork.id)).toBe(false);
});

it("saves weekday mornings only with a chosen project on the host clock", async () => {
  using _env = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
    botWeekdayBrief: true,
    botProjectChats: true,
  });
  using _feed = weekdayFeed();
  const write = vi.fn(() => Effect.void);
  using _write = answerRpc(WS_METHODS.botsWeekdayChange, write);
  await using _app = await renderApp(homePath);
  await act(() => openBotPanel({ environmentId: ENVIRONMENT_ID, botId: BOT_ID, weekday: true }));
  const form = page.getByRole("dialog", { name: "Morning brief" });
  const action = (name: string) => form.getByRole("button", { name, exact: true });
  const toggle = form.getByRole("switch", { name: "Weekday mornings" });
  await expect.element(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect.element(action("Save")).toBeDisabled();
  await action("Change sources").click();
  await form.getByRole("switch", { name: "render" }).click();
  await action("Done").click();
  expect(write).not.toHaveBeenCalled();
  await action("Save").click();
  await expect.element(form).not.toBeInTheDocument();
  expect(write).toHaveBeenCalledExactlyOnceWith({
    action: "save",
    id: BOT_ID,
    revision: 1,
    version: null,
    timeZone: "UTC",
    hour: 8,
    sources: [],
    projectIds: [PROJECT_ID],
  });
});

function weekdayAccess() {
  const source = { key: "support", revision: 2, kind: "mail" } as const;
  const grant = "735a04b5-2e48-4bfa-88b2-e224d05fee93";
  const state = (version: string): BriefAccess => ({
    version: "empty",
    unavailable: false,
    google: { version: "one", unavailable: false },
    sources: [
      {
        ...source,
        label: "Gmail",
        sample: false,
        account: "sam@example.test",
        botIds: [BOT_ID],
        readGrants: [{ id: BOT_ID, version }],
      },
    ],
  });
  let publish = (_: string) => {};
  const access = answerRpc(WS_METHODS.botsBriefAccess, () =>
    Stream.callback<BriefAccess>((q) =>
      Effect.sync(() => {
        publish = (version) => void Queue.offerUnsafe(q, state(version));
        publish(grant);
      }),
    ),
  );
  return { ...access, ref: { ...source, grant }, regrant: (version: string) => publish(version) };
}

it("requires a fresh weekday selection after a bot loses and regains the same account", async () => {
  using _env = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
    botWeekdayBrief: true,
    botProjectChats: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
  });
  using _feed = weekdayFeed();
  using access = weekdayAccess();
  const write = vi.fn(() => Effect.void);
  using _write = answerRpc(WS_METHODS.botsWeekdayChange, write);
  await using _app = await renderApp(homePath);
  await act(() => openBotPanel({ environmentId: ENVIRONMENT_ID, weekday: true }));
  const form = page.getByRole("dialog", { name: "Morning brief" });
  const action = (name: string) => form.getByRole("button", { name, exact: true });
  await action("Jira Scout").click();
  await form.getByRole("switch", { name: "Weekday mornings" }).click();
  await expect.element(action("Save")).toBeEnabled();
  const grant = "16276f22-b7b6-486f-8f68-c2a0b7a41cbf";
  await act(() => access.regrant(grant));
  await expect.element(action("Save")).toBeDisabled();
  await action("Clear selection").click();
  await action("Change sources").click();
  const mailbox = form.getByRole("switch", { name: "Gmail" });
  await expect.element(mailbox).toHaveAttribute("aria-checked", "false");
  await mailbox.click();
  await action("Done").click();
  expect(write).not.toHaveBeenCalled();
  await action("Save").click();
  await expect.element(form).not.toBeInTheDocument();
  expect(write).toHaveBeenCalledExactlyOnceWith({
    action: "save",
    id: BOT_ID,
    revision: 1,
    version: null,
    timeZone: "UTC",
    hour: 8,
    sources: [{ ...access.ref, grant }],
    projectIds: [],
  });
});

it("cannot overwrite a weekday pause from another device", async () => {
  using _env = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
    botWeekdayBrief: true,
    botProjectChats: true,
  });
  using feed = weekdayFeed({ plan: weekdayPlan, receipt: null });
  const write = vi.fn(() => Effect.void);
  using _write = answerRpc(WS_METHODS.botsWeekdayChange, write);
  await using _app = await renderApp(homePath);
  await act(() => openBotPanel({ environmentId: ENVIRONMENT_ID, weekday: true, botId: BOT_ID }));
  const form = page.getByRole("dialog", { name: "Morning brief" });
  const action = (name: string) => form.getByRole("button", { name, exact: true });
  await form.getByRole("switch", { name: "Weekday mornings" }).click();
  await act(() =>
    feed.publish({
      plan: { ...weekdayPlan, version: "c4ce0d5e-b818-4dc6-9812-5ae1a63c088a", state: "paused" },
      receipt: null,
    }),
  );
  await expect.element(action("Save")).toBeDisabled();
  await expect.element(action("Remove")).toBeDisabled();
  await expect.element(form.getByRole("alert")).toBeVisible();
  await action("Cancel").click();
  expect(write).not.toHaveBeenCalled();
});

it("opens the exact weekday choices for a fresh read without starting one or following a regrant", async () => {
  using _env = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
    botWeekdayBrief: true,
    botProjectChats: true,
    briefApps: true,
    briefGoogle: true,
    botAppAccess: true,
  });
  using access = weekdayAccess();
  const plan = { ...weekdayPlan, sources: [access.ref] };
  const read = vi.fn(() => Effect.succeed(briefResult));
  const apps = vi.fn(() =>
    Effect.succeed({
      observedAt: weekdayPlan.nextAt,
      version: "empty",
      googleVersion: "one",
      coverage: [
        {
          key: access.ref.key,
          state: "checked",
          lastSuccess: weekdayPlan.nextAt,
          since: weekdayPlan.nextAt,
        },
      ],
      entries: [
        {
          id: "link",
          revision: 1,
          source: access.ref.key,
          title: "Invite links",
          at: weekdayPlan.nextAt,
          excerpt: "Sam Rivera\nCould you take a look?",
        },
        {
          id: "second",
          revision: 1,
          source: access.ref.key,
          title: "Another request",
          at: weekdayPlan.nextAt,
          excerpt: "Lee\nWhen is the next build?",
        },
      ],
      decisions: [
        { kind: "reply", entry: "link", source: access.ref.key, related: [] },
        { kind: "reply", entry: "second", source: access.ref.key, related: [] },
      ],
      drafts: [],
    } satisfies BriefAppsResult),
  );
  using _read = answerRpc(WS_METHODS.botsBrief, read);
  using _apps = answerRpc(WS_METHODS.botsBriefApps, apps);
  await using _app = await renderApp(homePath);
  await expect.element(chatTools()).toBeVisible();
  await act(() => openBrief({ environmentId: ENVIRONMENT_ID, botId: BOT_ID, weekday: plan }));
  const panel = page.getByRole("dialog", { name: "Morning brief" });
  const run = panel.getByRole("button", { name: "Run once" });
  await expect.element(run).toBeVisible();
  await expect.element(panel.getByRole("switch", { name: /render/ })).toBeChecked();
  await expect.element(panel.getByRole("switch", { name: "Gmail" })).toBeChecked();
  await expect.element(panel.getByText(/No model calls · UTC/)).toBeVisible();
  await expect
    .element(panel.getByRole("switch", { name: "Gmail" }))
    .toHaveAccessibleDescription("sam@example.test");
  await expect.element(run).toBeEnabled();
  expect(read).not.toHaveBeenCalled();
  expect(apps).not.toHaveBeenCalled();
  await run.click();
  await expect
    .element(
      page.getByRole("region", { name: "Morning brief" }).getByRole("button", { name: "Refresh" }),
    )
    .toBeVisible();
  const excerpt = page.getByText("Could you take a look?", { exact: true }).first();
  await expect.element(excerpt).toBeVisible();
  const entry = excerpt.element().closest("details")!;
  expect(entry.open).toBe(false);
  expect(entry.getBoundingClientRect().width).toBe(358);
  await excerpt.click();
  expect(entry.open).toBe(true);
  expect(entry.textContent?.match(/Could you take a look/g)).toHaveLength(1);
  const second = page.getByText("Another request", { exact: true }).first();
  await expect.element(second).toBeVisible();
  await page.viewport(760, 500);
  await expect.element(second).not.toBeVisible();
  const back = page.elementLocator(entry).getByText("Back", { exact: true });
  await expect.element(back).toBeVisible();
  await back.click();
  expect(entry.open).toBe(false);
  await expect.element(second).toBeVisible();
  await excerpt.click();
  expect(entry.open).toBe(true);
  expect(read).toHaveBeenCalledExactlyOnceWith({
    id: BOT_ID,
    revision: 1,
    timeZone: "UTC",
    projectIds: [PROJECT_ID],
  });
  expect(apps).toHaveBeenCalledExactlyOnceWith({
    id: BOT_ID,
    revision: 1,
    timeZone: "UTC",
    editing: [],
    sources: [{ key: access.ref.key, revision: access.ref.revision, readGrant: access.ref.grant }],
  });
  await act(() => access.regrant("3cc92884-5a59-423c-8039-c31ecb5ef91c"));
  await expect
    .element(
      page.getByRole("region", { name: "Morning brief" }).getByRole("button", { name: "Refresh" }),
    )
    .not.toBeInTheDocument();
  await expect.element(run).toBeDisabled();
  await expect.element(excerpt).not.toBeInTheDocument();
  await panel.getByRole("button", { name: "Clear selection" }).click();
  await expect.element(run).toBeDisabled();
  await panel.getByRole("switch", { name: "Gmail" }).click();
  await expect.element(run).toBeEnabled();
  await panel.getByRole("button", { name: "Cancel" }).click();
  expect(apps).toHaveBeenCalledTimes(1);
});

it("anchors a private weekday result without sending it to the model and dismisses just that delivery", async () => {
  using _env = installFakeEnvironment([home, projectWork], {
    bots: directory(home.id),
    botBrief: true,
    botProjectChats: true,
    botWeekdayBrief: true,
  });
  const dueAt = "2026-03-17T08:00:00.000Z";
  const slot = { dueAt, updatedAt: dueAt };
  const receipt = { ...slot, state: "running" } as const;
  using feed = weekdayFeed({ plan: weekdayPlan, receipt });
  const dismiss = vi.fn(() => Effect.void);
  using _change = answerRpc(WS_METHODS.botsWeekdayChange, dismiss);
  await using _app = await renderApp(homePath);
  const row = page.getByRole("region", { name: "Scheduled brief" });
  const action = (name: string) => row.getByRole("button", { name });
  const shows = (text: string) =>
    vi.waitFor(() => expect(row.element().textContent).toContain(text));
  await expect.element(row).toBeVisible();
  await shows("Checking…");
  await expect.element(action("Dismiss")).not.toBeInTheDocument();
  const reply = page.getByText("Answer 0 for bot-home.");
  await expect.element(reply).toBeVisible();
  expect(
    row.element().compareDocumentPosition(reply.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  const complete = {
    ...slot,
    state: "ready",
    mail: 0,
    calendar: { total: 3, next: "2026-03-17T10:30:00.000Z" },
    projects: { total: 2, working: 1 },
  } as const;
  await act(() => feed.publish({ plan: weekdayPlan, receipt: complete }));
  await shows("0 in the last 24 hours");
  await shows("Next at 10:30");
  await shows("2 need attention · 1 working");
  await page.viewport(760, 500);
  await action("Review sources").click();
  const panel = page.getByRole("dialog", { name: "Morning brief" });
  await expect.element(panel.getByRole("switch", { name: /render/ })).toBeChecked();
  const rect = panel.element().getBoundingClientRect();
  expect(rect.width).toBe(420);
  expect(rect.top).toBeGreaterThan(0);
  expect(rect.bottom).toBeLessThan(500);
  expect(panel.element().querySelector(".messenger-dialog-body")?.scrollTop).toBe(0);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await action("Routine").click();
  await expect.element(page.getByRole("switch", { name: "Weekday mornings" })).toBeChecked();
  await userEvent.keyboard("{Escape}");
  for (const [state, message] of [
    ["partial", "incomplete"],
    ["missed", "missed"],
    ["interrupted", "interrupted"],
    ["failed", "Could not read"],
  ] as const) {
    await act(() => feed.publish({ plan: weekdayPlan, receipt: { ...slot, state } }));
    await shows(message);
    expect(row.element().textContent).not.toContain("Next at");
  }
  await action("Dismiss").click();
  expect(dismiss).toHaveBeenCalledExactlyOnceWith({
    action: "dismiss",
    id: BOT_ID,
    version: weekdayPlan.version,
    dueAt,
  });
  await act(() => feed.publish({ plan: weekdayPlan, receipt: null }));
  await expect.element(row).not.toBeInTheDocument();
  expect(isThreadSubscribed(projectWork.id)).toBe(false);
  expect(dispatchedCommands().some((item) => item.type === "message.dispatch")).toBe(false);
});

it.each([true, false])(
  "shows a weekday update in the bot list without opening private sources, compatible host %s",
  async (compatible) => {
    const bot = {
      ...scout(home.id),
      weekday: { status: "briefReady", updatedAt: weekdayPlan.nextAt },
    } as const;
    using _env = installFakeEnvironment([home, projectWork], {
      bots: { bots: [bot], connectors: [] },
      botWeekdayBrief: compatible,
      botBrief: true,
      botProjectChats: true,
    });
    const read = vi.fn(() => Stream.never);
    using _feed = answerRpc(WS_METHODS.botsWeekday, read);
    await using _app = await renderApp(`/${ENVIRONMENT_ID}/${projectWork.id}`);
    const rail = page.getByTestId("sidebar-bots");
    await expect.element(rail.getByText(bot.name, { exact: true })).toBeVisible();
    const label = rail.getByText("Morning brief", { exact: true });
    if (compatible) await expect.element(label).toBeVisible();
    else await expect.element(label).not.toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
    expect(isThreadSubscribed(home.id)).toBe(false);
  },
);

it("opens private research from an empty Home without a team or a turn and keeps the chat draft", async () => {
  const lead = { ...scout(null), kind: "bot" as const };
  using _environment = installFakeEnvironment([], {
    bots: { bots: [lead], connectors: [] },
    botProjectChats: true,
    botResearch: true,
    botTeamRequests: true,
  });
  const reads: unknown[] = [];
  using _feed = answerRpc(WS_METHODS.botsTeamFeed, (input) => {
    reads.push(input);
    return Stream.make([]);
  });
  const store = useComposerDraftStore.getState();
  using _restore = { [Symbol.dispose]: () => useComposerDraftStore.setState(store, true) };
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  const id = DraftId.make("private-research");
  store.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, SCRATCH_PROJECT_ID), id, {
    threadId: ThreadId.make("private-research-draft"),
    bot: { id: BOT_ID, home: true },
  });
  const path = `/draft/${id}`;
  await using app = await renderApp(path);
  const prompt = page.getByTestId("composer-editor");
  const starter = page.getByRole("button", { name: "Help me research something" });
  const form = page.getByRole("dialog", { name: "Research" });
  await starter.click();
  await expect.element(form.getByRole("textbox", { name: "Question" })).toBeVisible();
  await expect.element(form.getByRole("button", { name: "Preview" })).toBeDisabled();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect.element(form).not.toBeInTheDocument();
  expect(dispatchedCommands()).toHaveLength(0);
  await prompt.click();
  await userEvent.keyboard("Only for the main chat");
  await revealHomeTools();
  await page.getByRole("menuitem", { name: "Routine" }).click();
  await page.getByRole("menuitem", { name: "Research" }).click();
  await expect.element(form.getByRole("textbox", { name: "Question" })).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await expect.element(form).not.toBeInTheDocument();
  await expect.element(prompt).toHaveTextContent("Only for the main chat");
  expect(reads).toContainEqual({ leadId: lead.id, threadId: null, includeResearch: true });
  expect(app.router.state.location.pathname).toBe(path);
  expect(dispatchedCommands()).toHaveLength(0);
});
