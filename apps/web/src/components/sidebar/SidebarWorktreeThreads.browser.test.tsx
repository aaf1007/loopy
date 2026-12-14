import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import { useUiStateStore } from "~/uiStateStore";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  isThreadSubscribed,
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

it("opens finished worktree children from a trimmed shell without streaming siblings", async () => {
  await page.viewport(1440, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const initial = threadWithHistory("unrelated", 1);
  const parent = threadWithHistory("coordinator", 1);
  const children = ["syntax", "explorer", "shortcuts", "themes"].map((name) => ({
    ...threadWithHistory(name, 1),
    isolatedChild: { parent: parent.id, branch: "feat/" + name },
  }));
  using _environment = installFakeEnvironment([initial, parent, ...children]);
  // A collapsed project only shows the active thread, hiding the coordinator.
  const { projectExpandedById } = useUiStateStore.getState();
  using _expansion = { [Symbol.dispose]: () => useUiStateStore.setState({ projectExpandedById }) };
  useUiStateStore.setState({ projectExpandedById: {} });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${initial.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("Answer 0 for unrelated.", { exact: true })).toBeVisible();
  const group = page.getByRole("button", { name: "4 agents", exact: true });
  await expect.element(group, { timeout: 3500 }).toBeVisible();
  expect(children.some((child) => isThreadSubscribed(child.id))).toBe(false);
  (group.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  for (const child of children) {
    await expect
      .element(page.getByRole("button", { name: new RegExp(child.isolatedChild.branch) }), {
        timeout: 3500,
      })
      .toBeVisible();
  }
  expect(children.some((child) => isThreadSubscribed(child.id))).toBe(false);
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByRole("button", { name: /feat\/explorer/ })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("button", { name: /feat\/explorer/ }))
    .toHaveAttribute("aria-current", "page");
  await vi.waitFor(() => expect(isThreadSubscribed(children[1]!.id)).toBe(true));
  expect(isThreadSubscribed(children[0]!.id)).toBe(false);
  const expanded = page.getByRole("button", { name: "4 done", exact: true });
  (expanded.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("button", { name: /feat\/syntax/ })).not.toBeInTheDocument();
  expect(router.state.location.pathname).toContain(children[1]!.id);
});
