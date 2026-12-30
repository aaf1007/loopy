import { createMemoryHistory } from "@tanstack/react-router";
import {
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  WS_METHODS,
  type BotDirectory,
  type ThreadLeadSnapshot,
  type ThreadLeadWrite,
  type ContextMenuItem,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Stream from "effect/Stream";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import stylesheet from "~/index.css?inline";
import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { openCommandPalette } from "~/commandPaletteBus";
import { emptyViews, useSplitViews } from "./chat/splitViews";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { readLocalApi } from "~/localApi";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  dispatchedCommands,
  answerRpc,
  emitThreadShell,
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  runningRun,
  SCRATCH_PROJECT_ID,
  threadWithHistory,
  threadWithQuestion,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { threadActionRequiresOperate, type ThreadActionMenuId } from "./threadActionMenu.logic";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

async function openThread(thread: FakeThread) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1100, 700);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  return {
    router,
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      // AppRoot shares the shell cache, which would carry this test's threads into the next.
      appAtomRegistry.reset();
    },
  };
}

const palette = page.getByTestId("command-palette");
const goToFile = page.getByText("Go to file", { exact: true });

const BOT_ID = "6f9f3b8e-2d4c-4b7a-9e1f-0c5d2a7b8e41";
const plain: FakeThread = { ...threadWithHistory("thread-a", 1), branch: "feature" };
const running = threadWithHistory("thread-running", 1);
const home: FakeThread = {
  ...threadWithHistory("bot-home", 1),
  projectId: SCRATCH_PROJECT_ID,
  bot: { id: BOT_ID, home: true, revision: 1, projectId: null },
};
const threads: ReadonlyArray<FakeThread> = [
  plain,
  {
    ...running,
    runs: [runningRun(running.id, "thread-running-run-0", 1, "thread-running-user-0")],
  },
  home,
  { ...threadWithHistory("subagent", 1), providerSubagentOf: plain.id },
];
const bots: BotDirectory = {
  bots: [
    {
      id: BOT_ID,
      revision: 1,
      name: "Jira Scout",
      avatar: "Scout",
      enabled: true,
      modelSelection: null,
      pending: 0,
      toolCount: 0,
      needsReview: false,
      homeThreadId: home.id,
    },
  ],
  connectors: [],
};

/** Every row the palette lists, marked when it is greyed out. */
const listedRows = () =>
  [...document.querySelectorAll('[data-slot="command-list"] .truncate')].map((title) =>
    title.closest('[role="option"]') ? title.textContent : `${title.textContent} (off)`,
  );
const labelOf = (item: { readonly label: string; readonly disabled?: boolean }) =>
  item.disabled ? `${item.label} (off)` : item.label;

const viewers: ReadonlyArray<{ viewer: string; scopes: ReadonlyArray<AuthEnvironmentScope> }> = [
  { viewer: "a client that can change threads", scopes: AuthStandardClientScopes },
  { viewer: "a read-only client", scopes: [AuthOrchestrationReadScope] },
];

it.each(threads.flatMap((thread) => viewers.map((viewer) => ({ ...viewer, thread }))))(
  "offers what the title menu of $thread.id lets $viewer do",
  async ({ scopes, thread }) => {
    const canOperate = scopes.includes(AuthOrchestrationOperateScope);
    using _environment = installFakeEnvironment(threads, { acceptCommands: true, bots, scopes });
    await using _app = await openThread(thread);
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    using show = vi.spyOn(readLocalApi()!.contextMenu, "show").mockResolvedValue(null);
    await userEvent.click(page.getByRole("button", { name: /^Thread actions for / }));
    await vi.waitFor(() => expect(show).toHaveBeenCalledOnce());
    const menu = show.mock.lastCall![0] as ReadonlyArray<ContextMenuItem<ThreadActionMenuId>>;

    await act(() => openCommandPalette({ query: ">" }));
    await expect.element(goToFile).toBeVisible();
    const listed = listedRows();
    const offered = menu.filter(
      (item) =>
        // The palette has its own rows for these two.
        item.id !== "project-settings" &&
        !(
          item.id === "new-thread-on-branch" &&
          listed.includes(`New thread here · ${thread.branch ?? "main"}`)
        ) &&
        (canOperate || !threadActionRequiresOperate(item.id)),
    );
    expect(
      listed.slice(listed.indexOf("Show linked items (off)") + 1, listed.indexOf("Go to file")),
    ).toEqual([...(canOperate ? ["Restart agent session"] : []), ...offered.map(labelOf)]);
    expect(listed.includes("Link pull request to thread")).toBe(canOperate);
    expect(listed.includes("Project settings")).toBe(
      menu.some((item) => item.id === "project-settings"),
    );

    for (const parent of offered.filter((item) => item.children && !item.disabled)) {
      await page.getByRole("option", { name: parent.label, exact: true }).click();
      await vi.waitFor(() =>
        expect(listedRows(), parent.label).toEqual(parent.children!.map(labelOf)),
      );
      await userEvent.keyboard("{Escape}");
      await expect.element(goToFile).toBeVisible();
    }
  },
);

it.each([true, false])(
  "offers the focused agent's project commands only for coding chats (%s)",
  async (coding) => {
    using _style = installAppStyles();
    const thread = coding
      ? { ...plain, bot: { ...home.bot!, home: false, projectId: PROJECT_ID } }
      : home;
    using _environment = installFakeEnvironment([thread], {
      botProjectChats: true,
      bots: { ...bots, bots: [{ ...bots.bots[0]!, kind: coding ? "coding" : "bot" }] },
    });
    await using _app = await openThread(thread);
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    await act(() => openCommandPalette({ query: ">" }));
    await expect.element(goToFile).toBeVisible();
    await vi.waitFor(() => {
      for (const name of ["New chat with Jira Scout", "Toggle terminal drawer", "Review changes"]) {
        expect(
          listedRows().some((row) => row.startsWith(name)),
          name,
        ).toBe(coding);
      }
    });
    if (coding) {
      await page.getByRole("option", { name: /New chat with Jira Scout/ }).click();
      await expect.element(page.getByRole("combobox", { name: "Target project" })).toBeVisible();
      expect(dispatchedCommands().filter((entry) => entry.type !== "thread.visit")).toEqual([]);
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    }
    await userEvent.keyboard("{Escape}");
    await expect.element(palette).not.toBeInTheDocument();
  },
);

async function runFromPalette(query: string) {
  await act(() => openCommandPalette({ query }));
  await expect.element(page.getByRole("combobox")).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(palette).not.toBeInTheDocument();
}

it.each([
  { query: "settle thread", type: "thread.settle" },
  { query: "snooze tomorrow", type: "thread.snooze" },
])("moves to the next thread after $type", async ({ query, type }) => {
  const next = threadWithHistory("thread-b", 1);
  using _environment = installFakeEnvironment([plain, next], { acceptCommands: true });
  await using _app = await openThread(plain);
  await expect.element(page.getByText("Answer 0 for thread-a.")).toBeVisible();

  await runFromPalette(query);

  await expect.element(page.getByText("Answer 0 for thread-b.")).toBeVisible();
  expect(dispatchedCommands()).toContainEqual(
    expect.objectContaining({ type, threadId: plain.id }),
  );
});

it("keeps focus in the title it renames once the palette is gone", async () => {
  using _environment = installFakeEnvironment([plain], { acceptCommands: true });
  await using _app = await openThread(plain);
  await expect.element(page.getByText("Answer 0 for thread-a.")).toBeVisible();

  await runFromPalette("rename thread");
  await userEvent.keyboard("Renamed from the palette{Enter}");

  await expect
    .poll(() => dispatchedCommands())
    .toContainEqual(
      expect.objectContaining({ threadId: plain.id, title: "Renamed from the palette" }),
    );
});

function installAppStyles() {
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  return { [Symbol.dispose]: () => style.remove() };
}

function leadUpdates(initial: ThreadLeadSnapshot, replies: ReadonlyArray<ThreadLeadSnapshot>) {
  const writes: ThreadLeadWrite[] = [];
  const responses = replies.map(() => Deferred.makeUnsafe<ThreadLeadSnapshot>());
  return {
    writes,
    subscribe: () =>
      Stream.succeed(initial).pipe(
        Stream.concat(
          Stream.fromIterable(responses).pipe(
            Stream.mapEffect((response) => Deferred.await(response)),
          ),
        ),
        Stream.concat(Stream.never),
      ),
    write: (input: ThreadLeadWrite) =>
      Effect.gen(function* () {
        const index = writes.length;
        writes.push(input);
        yield* Deferred.succeed(responses[index]!, replies[index]!);
      }),
  };
}

it("promotes from the palette without losing a draft, keeps details closed and opens a linked source", async () => {
  using _style = installAppStyles();
  const asking = threadWithQuestion("member", "Which file should change?");
  const member = { ...asking, pendingRuntimeRequest: asking.runtimeRequests![0]! };
  const agent = { ...threadWithHistory("agent", 1), providerSubagentOf: plain.id };
  const leads = leadUpdates({ revision: 0, leads: [] }, [
    {
      revision: 1,
      leads: [
        {
          threadId: plain.id,
          projectId: PROJECT_ID,
          revision: 1,
          goal: "Ship it",
          completed: false,
          linkedThreadIds: [member.id],
        },
      ],
    },
  ]);
  const { writes } = leads;
  using _environment = installFakeEnvironment(
    [plain, member, agent, threadWithHistory("other", 1)],
    { acceptCommands: true, leads, privateFixes: true },
  );
  using _fixes = answerRpc(WS_METHODS.privateFixFeed, () =>
    Stream.succeed({ results: [] }).pipe(Stream.concat(Stream.never)),
  );
  await using app = await openThread(plain);
  const editor = page.getByRole("textbox", { name: `Message ${plain.title}`, exact: true });
  await userEvent.click(editor);
  await userEvent.keyboard("Keep this draft");
  const path = app.router.state.location.pathname;
  await runFromPalette("promote to lead");
  const goal = page.getByRole("textbox", { name: "Goal" });
  await expect.element(goal).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(writes).toEqual([]);
  await runFromPalette("promote to lead");
  await goal.fill("Ship it");
  const choice = page.getByRole("checkbox", { name: /Thread member/ });
  await expect.element(choice).not.toBeChecked();
  await expect
    .element(page.getByRole("checkbox", { name: /Thread agent/ }))
    .not.toBeInTheDocument();
  await choice.click();
  await page.getByRole("button", { name: "Promote to Lead", exact: true }).click();
  const lead = page.getByRole("button", { name: "Lead needs attention", exact: true });
  await expect.element(lead).toBeVisible();
  await expect.element(editor).toHaveTextContent("Keep this draft");
  await expect.element(editor).toHaveFocus();
  expect(app.router.state.location.pathname).toBe(path);
  expect(writes).toEqual([
    {
      thread: { environmentId: ENVIRONMENT_ID, threadId: plain.id },
      projectId: PROJECT_ID,
      expectedRevision: 0,
      change: {
        type: "promote",
        goal: "Ship it",
        links: [{ environmentId: ENVIRONMENT_ID, threadId: member.id }],
      },
    },
  ]);
  expect(
    dispatchedCommands().some(
      (command) => command.type === "thread.create" || command.type === "message.dispatch",
    ),
  ).toBe(false);
  await expect.element(page.getByText("Ship it")).not.toBeInTheDocument();
  await lead.click();
  await expect.element(page.getByText("Ship it")).toBeVisible();
  const more = page.getByRole("button", { name: "More Lead actions" });
  await more.click();
  await expect.element(page.getByRole("menuitem", { name: "Morning plan" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Checkout demo" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(more).toHaveFocus();
  await expect.element(page.getByText("Delegated agent", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Answer question", { exact: true })).toBeVisible();
  await page.viewport(390, 844);
  const details = page.getByRole("dialog", { name: "Lead goal" });
  await expect.element(details, { timeout: 2000 }).toBeVisible();
  await vi.waitFor(() => {
    const bounds = details.element().getBoundingClientRect();
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(390);
    expect(details.element().scrollWidth).toBeLessThanOrEqual(details.element().clientWidth);
  });
  await page.viewport(1100, 700);
  await userEvent.keyboard("{Escape}");
  await expect.element(lead).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await page.getByRole("button", { name: /Thread member.*Linked thread/ }).click();
  await expect.element(page.getByText("Which file should change?")).toBeVisible();
  await runFromPalette("open lead");
  await expect.element(editor).toHaveTextContent("Keep this draft");
  await userEvent.click(editor);
  await act(() => emitThreadShell({ ...threadWithHistory("member", 1), title: "Renamed member" }));
  await expect.element(page.getByRole("button", { name: "Lead", exact: true })).toBeVisible();
  await expect.element(editor).toHaveFocus();
  await expect.element(page.getByText("Ship it")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Lead", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: /Renamed member.*Linked thread/ }))
    .toBeVisible();
  await expect.element(page.getByText("Answer question", { exact: true })).not.toBeInTheDocument();
});

it("keeps the linked pane active after the Lead dialog finishes closing", async () => {
  using _style = installAppStyles();
  const saved = useSplitViews.getState();
  using _restore = { [Symbol.dispose]: () => useSplitViews.setState(saved, true) };
  useSplitViews.setState(emptyViews, true);
  const asking = threadWithQuestion("peer", "Which file should change?");
  const peer = { ...asking, pendingRuntimeRequest: asking.runtimeRequests![0]! };
  const lead = {
    threadId: plain.id,
    projectId: PROJECT_ID,
    revision: 1,
    goal: "Release",
    completed: false,
    linkedThreadIds: [peer.id],
  };
  const leads = leadUpdates({ revision: 1, leads: [lead] }, []);
  using _environment = installFakeEnvironment([plain, peer], { acceptCommands: true, leads });
  await using app = await openThread(plain);
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await page.getByRole("option", { name: /Thread peer/ }).click();
  const trigger = page.getByRole("button", { name: "Lead needs attention", exact: true });
  await trigger.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(trigger).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await page.getByRole("button", { name: /Thread peer.*Linked thread/ }).click();
  await vi.waitFor(() => {
    expect(document.querySelector("[data-conversation-dialog]")).toBeNull();
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${peer.id}`);
    expect(
      document.querySelector("[data-thread-pane-active=true]")?.getAttribute("data-thread-pane"),
    ).toBe(`${ENVIRONMENT_ID}:${peer.id}`);
  });
  expect(document.querySelectorAll("[data-thread-pane]")).toHaveLength(2);
  await expect.element(trigger).not.toHaveFocus();
});

it("edits, completes, reopens and stops a Lead at narrow width, then starts with no selection", async () => {
  using _style = installAppStyles();
  const member = threadWithHistory("member", 1);
  const first = {
    threadId: plain.id,
    projectId: PROJECT_ID,
    revision: 1,
    goal: "Ship it",
    completed: false,
    linkedThreadIds: [member.id],
  };
  const edited = { ...first, revision: 2, goal: "Review it", linkedThreadIds: [] };
  const leads = leadUpdates({ revision: 1, leads: [first] }, [
    { revision: 2, leads: [edited] },
    { revision: 3, leads: [{ ...edited, revision: 3, completed: true }] },
    { revision: 4, leads: [{ ...edited, revision: 4 }] },
    { revision: 5, leads: [] },
  ]);
  using _environment = installFakeEnvironment([plain, member], { acceptCommands: true, leads });
  await using _app = await openThread(plain);
  await expect.element(page.getByRole("button", { name: /^Lead/ })).toBeVisible();
  await page.viewport(420, 700);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const lead = button("Lead");
  await lead.click();
  const more = button("More Lead actions");
  const command = (name: string) => page.getByRole("menuitem", { name, exact: true });
  await expect.element(button("Edit Lead")).not.toBeInTheDocument();
  await more.click();
  await command("Edit Lead").click();
  const goal = page.getByRole("textbox", { name: "Goal" });
  await expect.element(goal).toHaveValue("Ship it");
  await goal.fill("Review it");
  const choice = page.getByRole("checkbox", { name: /Thread member/ });
  await expect.element(choice).toBeChecked();
  await choice.click();
  await button("Save changes").click();
  await lead.click();
  await expect.element(page.getByText("Review it", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Linked thread", { exact: true })).not.toBeInTheDocument();
  await more.click();
  await command("Mark complete").click();
  await button("Reopen goal").click();
  await more.click();
  await expect.element(command("Mark complete")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(more).toHaveFocus();
  await button("Stop leading").click();
  await expect.element(page.getByText(/Remove this goal and all links/)).toBeVisible();
  expect(leads.writes).toHaveLength(3);
  await button("Stop leading").click();
  await expect.element(lead).not.toBeInTheDocument();
  await expect.element(page.getByText("Answer 0 for thread-a.")).toBeVisible();
  await runFromPalette("promote to lead");
  await expect.element(goal).toHaveValue("");
  await expect.element(choice).not.toBeChecked();
  await button("Cancel").click();
  expect(
    leads.writes.map(({ expectedRevision, change }) => ({ expectedRevision, change })),
  ).toEqual([
    { expectedRevision: 1, change: { type: "edit", goal: "Review it", links: [] } },
    { expectedRevision: 2, change: { type: "complete" } },
    { expectedRevision: 3, change: { type: "reopen" } },
    { expectedRevision: 4, change: { type: "stop" } },
  ]);
});
