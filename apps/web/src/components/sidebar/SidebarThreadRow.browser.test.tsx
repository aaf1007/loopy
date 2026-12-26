import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import { ProviderInstanceId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useUiStateStore } from "~/uiStateStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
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
