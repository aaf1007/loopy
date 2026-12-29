import { ConnectionTransientError } from "@t3tools/client-runtime/connection";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  type BotCheckoutStatus,
  type BotDirectory,
  ProviderInstanceId,
  RunId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useUiStateStore } from "~/uiStateStore";
import { addGroup, emptyViews, useSplitViews } from "../chat/splitViews";
import { layoutThreadSelection } from "../chat/threadLayout";
import {
  ENVIRONMENT_ID,
  answerRpc,
  emitThreadShell,
  fakeDriver,
  installFakeEnvironment,
  threadWithHistory,
  threadWithQuestion,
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

it("shows each folder row's provider icon, keeping the slot for an unknown provider", async () => {
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  const known = threadWithHistory("on-codex", 1);
  const unknown = threadWithHistory("on-removed-provider", 1, {
    instanceId: ProviderInstanceId.make("removed"),
    model: "gone",
  });
  using _environment = installFakeEnvironment([known, unknown]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${known.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const providerSlot = (title: string) =>
    page
      .getByTestId("sidebar-row-folder")
      .filter({ hasText: title })
      .getByTestId("sidebar-row-provider");
  await expect.element(providerSlot(known.title)).toBeInTheDocument();
  await vi.waitFor(() => {
    expect(providerSlot(known.title).element().querySelector("svg")).not.toBeNull();
  });
  await expect.element(providerSlot(unknown.title)).toBeEmptyDOMElement();
});

it("shows an unread thread as a card until it is opened and left", async () => {
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  await page.viewport(1440, 900);
  const quiet = threadWithHistory("quiet", 1);
  const unread = {
    ...threadWithHistory("unread", 1),
    branch: "someone/checkout-rounding",
    visitsKeptByClient: true as const,
  };
  using _environment = installFakeEnvironment([quiet, unread]);
  const { threadLastVisitedAtById } = useUiStateStore.getState();
  using _visits = {
    [Symbol.dispose]: () => useUiStateStore.setState({ threadLastVisitedAtById }),
  };
  const unreadKey = scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId: unread.id });
  useUiStateStore.setState({
    threadLastVisitedAtById: { [unreadKey]: "2026-01-01T00:00:00.000Z" },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${quiet.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const row = page.getByRole("button", { name: /^Thread unread, / });
  await expect.element(row).toHaveAccessibleName("Thread unread, Done, render");
  await expect.element(row).toHaveAttribute("data-testid", "sidebar-row-card");
  // Branch names share their owner's prefix, which would fill a narrow card.
  expect(row.element().textContent).toMatch(/^checkout-rounding/);
  await expect
    .element(page.getByRole("button", { name: "Thread quiet, render" }))
    .toHaveAttribute("data-testid", "sidebar-row-folder");

  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: unread.id },
  });
  await expect.element(row).toHaveAttribute("aria-current", "page");
  await expect.element(row).toHaveAccessibleName("Thread unread, render");
  await expect.element(row).toHaveAttribute("data-testid", "sidebar-row-card");

  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: quiet.id },
  });
  await expect.element(row).toHaveAttribute("data-testid", "sidebar-row-folder");
});

const checkoutWorker: FakeThread = {
  ...threadWithHistory("worker", 1, {
    instanceId: ProviderInstanceId.make("devReplay"),
    model: "checkout",
  }),
  visitsKeptByClient: true,
};

/** Two unread finished threads, one of them the checkout worker the bot directory reports on. */
async function renderCheckoutWorker(
  options: Pick<
    NonNullable<Parameters<typeof installFakeEnvironment>[1]>,
    "privateFixes" | "scopes"
  > = { privateFixes: true },
) {
  const cleanup = new AsyncDisposableStack();
  cleanup.defer(() => appAtomRegistry.reset());
  const open = threadWithHistory("open", 1);
  const other = { ...threadWithHistory("other", 1), visitsKeptByClient: true as const };
  const directory = (status: BotCheckoutStatus): BotDirectory => ({
    bots: [
      {
        id: "6f9f3b8e-2d4c-4b7a-9e1f-0c5d2a7b8e41",
        revision: 1,
        name: "Dawn",
        avatar: "Sunny",
        enabled: true,
        modelSelection: null,
        pending: 0,
        toolCount: 0,
        needsReview: false,
        homeThreadId: null,
        checkout: {
          status,
          updatedAt: "2026-12-28T22:11:25.000Z",
          run: { threadId: checkoutWorker.id, runId: checkoutWorker.runs[0]!.id },
        },
      },
    ],
    connectors: [],
  });
  cleanup.use(
    installFakeEnvironment([open, checkoutWorker, other], {
      ...options,
      bots: directory("failed"),
    }),
  );
  let updates: Queue.Queue<BotDirectory> | undefined;
  const opened = { directory: 0, work: 0, chats: [] as unknown[] };
  cleanup.use(
    answerRpc(WS_METHODS.botsSubscribe, () => {
      opened.directory++;
      return Stream.unwrap(
        Effect.map(Queue.unbounded<BotDirectory>(), (queue) => {
          updates = queue;
          return Stream.succeed(directory("failed")).pipe(Stream.concat(Stream.fromQueue(queue)));
        }),
      );
    }),
  );
  cleanup.use(
    answerRpc(WS_METHODS.privateFixWork, () => {
      opened.work++;
      return Stream.never;
    }),
  );
  cleanup.use(
    answerRpc(WS_METHODS.privateFixFeed, (input: unknown) => {
      opened.chats.push(input);
      return Stream.never;
    }),
  );
  const { threadLastVisitedAtById } = useUiStateStore.getState();
  cleanup.defer(() => useUiStateStore.setState({ threadLastVisitedAtById }));
  useUiStateStore.setState({
    threadLastVisitedAtById: Object.fromEntries(
      [checkoutWorker.id, other.id].map((threadId) => [
        scopedThreadKey({ environmentId: ENVIRONMENT_ID, threadId }),
        "2026-01-01T00:00:00.000Z",
      ]),
    ),
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1440, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${open.id}`] }),
  );
  await router.load();
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  return {
    opened,
    row: page.getByRole("button", { name: /^Thread worker, / }),
    otherRow: page.getByRole("button", { name: /^Thread other, / }),
    report: (status: BotCheckoutStatus) =>
      act(() => {
        if (!updates) throw new Error("No bot directory subscription");
        Queue.offerUnsafe(updates, directory(status));
      }),
    [Symbol.asyncDispose]: () => cleanup.disposeAsync(),
  };
}

it("shows a checkout worker's check result where its finished run would read Done", async () => {
  await using app = await renderCheckoutWorker();
  await expect.element(app.row).toHaveAccessibleName("Thread worker, Checkout failed, render");
  for (const [status, label] of [
    ["working", "Working"],
    [{ passed: 3 }, "Done"],
    ["stale", "Recheck needed"],
    ["unavailable", "Evidence unavailable"],
    ["stopped", "Run complete"],
    ["failed", "Checkout failed"],
  ] as const) {
    await app.report(status);
    await expect.element(app.row).toHaveAccessibleName(`Thread worker, ${label}, render`);
    await expect.element(app.otherRow).toHaveAccessibleName("Thread other, Done, render");
  }
  // The row shares the Bots section's subscription. Only the open chat reads its own checkouts.
  expect(app.opened).toEqual({
    directory: 1,
    work: 0,
    chats: [{ kind: "thread", threadId: "open" }],
  });

  const { pendingRuntimeRequest, runtimeRequests } = threadWithQuestion("worker", "Which total?");
  await act(() =>
    emitThreadShell({
      ...checkoutWorker,
      ...(runtimeRequests ? { runtimeRequests } : {}),
      pendingRuntimeRequest: pendingRuntimeRequest ?? runtimeRequests![0]!,
    }),
  );
  await expect.element(app.row).toHaveAccessibleName("Thread worker, Input, render");

  const later = threadWithHistory("worker", 1).runs[0]!;
  await act(() =>
    emitThreadShell({
      ...checkoutWorker,
      modelSelection: later.modelSelection,
      runs: [...checkoutWorker.runs, { ...later, id: RunId.make("later-turn"), ordinal: 2 }],
    }),
  );
  await expect.element(app.row).toHaveAccessibleName("Thread worker, Done, render");
});

it.each([
  ["private fixes are off", { privateFixes: false }],
  [
    "this session cannot see checkouts",
    // Operating threads implies every other permission checkouts need on an older session.
    {
      privateFixes: true,
      scopes: AuthStandardClientScopes.filter((scope) => scope !== AuthOrchestrationReadScope),
    },
  ],
])("says only that a checkout worker's run ended while %s", async (_reason, options) => {
  await using app = await renderCheckoutWorker(options);
  await expect.element(app.row).toHaveAccessibleName("Thread worker, Run complete, render");
  await expect.element(app.otherRow).toHaveAccessibleName("Thread other, Done, render");
});

it("marks a split view for its checkout worker only while that result needs a look", async () => {
  const views = useSplitViews.getState();
  using _views = { [Symbol.dispose]: () => useSplitViews.setState(views, true) };
  await using app = await renderCheckoutWorker();
  await expect.element(app.row).toHaveAccessibleName("Thread worker, Checkout failed, render");
  const pair = layoutThreadSelection(
    ["worker", "other"].map((id) => ({
      kind: "server",
      threadRef: { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make(id) },
    })),
    { width: 1200, height: 800 },
  )!;
  await act(() => useSplitViews.setState({ ...addGroup(emptyViews, pair, 0), current: null }));
  const split = page.getByRole("region", { name: "Split view 1" });
  const attention = split.getByRole("button", { name: "Needs attention (1)" });
  const working = split.getByRole("button", { name: "Working" });
  await expect.element(attention).toBeVisible();
  await app.report("working");
  await expect.element(working).toBeVisible();
  await expect.element(attention).not.toBeInTheDocument();
  await app.report({ passed: 3 });
  await expect.element(working).not.toBeInTheDocument();
  await expect.element(attention).not.toBeInTheDocument();
});

it("drops a checkout result it can no longer confirm when the host disconnects", async () => {
  const lost = Promise.withResolvers<void>();
  const connect = fakeDriver.connect;
  using _connect = vi
    .spyOn(fakeDriver, "connect")
    .mockImplementationOnce((entry) =>
      connect(entry).pipe(
        Effect.map((lease) => ({
          ...lease,
          session: {
            ...lease.session,
            closed: Effect.promise(() => lost.promise).pipe(
              Effect.andThen(
                Effect.fail(
                  new ConnectionTransientError({ reason: "transport", detail: "Host went away" }),
                ),
              ),
            ),
          },
        })),
      ),
    )
    .mockImplementation(() => Effect.never);
  await using app = await renderCheckoutWorker();
  await expect.element(app.row).toHaveAccessibleName("Thread worker, Checkout failed, render");
  await app.report({ passed: 3 });
  await expect.element(app.row).toHaveAccessibleName("Thread worker, Done, render");
  await act(() => lost.resolve());
  await expect.element(app.row).toHaveAccessibleName("Thread worker, Run complete, render");
});
