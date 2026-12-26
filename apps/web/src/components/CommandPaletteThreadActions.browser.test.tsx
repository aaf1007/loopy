import { createMemoryHistory } from "@tanstack/react-router";
import {
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  type BotDirectory,
  type ContextMenuItem,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { openCommandPalette } from "~/commandPaletteBus";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { readLocalApi } from "~/localApi";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  runningRun,
  SCRATCH_PROJECT_ID,
  threadWithHistory,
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
