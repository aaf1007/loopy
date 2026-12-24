import { createMemoryHistory } from "@tanstack/react-router";
import { WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useUiStateStore } from "~/uiStateStore";
import {
  answerRpc,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  isThreadSubscribed,
  runningRun,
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
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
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
  // The open thread's header names its checkout too.
  await expect
    .element(page.getByRole("button", { name: /^Thread explorer · / }))
    .toHaveAttribute("aria-current", "page");
  await vi.waitFor(() => expect(isThreadSubscribed(children[1]!.id)).toBe(true));
  expect(isThreadSubscribed(children[0]!.id)).toBe(false);
  const expanded = page.getByRole("button", { name: "4 done", exact: true });
  (expanded.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByRole("button", { name: /feat\/syntax/ })).not.toBeInTheDocument();
  expect(router.state.location.pathname).toContain(children[1]!.id);
});

it("folds done agents under their own line while another agent works", async () => {
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  await page.viewport(1440, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const parent = threadWithHistory("lead", 1);
  const [parser, linter, docs] = ["parser", "linter", "docs"].map((name) => ({
    ...threadWithHistory(name, 1),
    isolatedChild: { parent: parent.id, branch: "feat/" + name },
  }));
  const working = {
    ...parser!,
    runs: [runningRun(parser!.id, "parser-run-0", 1, "parser-user-0")],
  };
  using _environment = installFakeEnvironment([parent, working, linter!, docs!]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("Answer 0 for lead.", { exact: true })).toBeVisible();
  const group = page.getByRole("button", { name: "3 agents", exact: true });
  await expect.element(group).toBeVisible();
  (group.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByRole("button", { name: "1 working · 2 done", exact: true }))
    .toHaveAttribute("aria-expanded", "true");
  const workingRow = page.getByRole("button", { name: /^Thread parser · .* · Working$/ });
  const linterRow = page.getByRole("button", { name: /^Thread linter · / });
  const docsRow = page.getByRole("button", { name: /^Thread docs · / });
  await expect.element(workingRow).toBeVisible();
  const doneLine = page.getByRole("button", { name: "2 done", exact: true });
  await expect.element(doneLine).toHaveAttribute("aria-expanded", "false");
  await expect.element(linterRow).not.toBeInTheDocument();
  await expect.element(docsRow).not.toBeInTheDocument();

  (doneLine.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(doneLine).toHaveAttribute("aria-expanded", "true");
  await expect.element(linterRow).toBeVisible();
  await expect.element(docsRow).toBeVisible();
  (linterRow.element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(doneLine).toHaveFocus();

  // Reopening the group folds the done agents away again.
  const summary = page.getByRole("button", { name: "1 working · 2 done", exact: true });
  (summary.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(workingRow).not.toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  await expect.element(workingRow).toBeVisible();
  await expect.element(doneLine).toHaveAttribute("aria-expanded", "false");
  await expect.element(linterRow).not.toBeInTheDocument();
});

it("keeps the agents line under a working thread's card", async () => {
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  await page.viewport(1440, 900);
  const lead = threadWithHistory("lead", 1);
  const parent = { ...lead, runs: [runningRun(lead.id, "lead-run-0", 1, "lead-user-0")] };
  const child = {
    ...threadWithHistory("parser", 1),
    isolatedChild: { parent: parent.id, branch: "feat/parser" },
  };
  using _environment = installFakeEnvironment([parent, child]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect
    .element(page.getByRole("button", { name: "Thread lead, Working, render" }))
    .toHaveAttribute("data-testid", "sidebar-row-card");
  await expect
    .element(page.getByRole("button", { name: "1 agent", exact: true }))
    .toBeInTheDocument();
});

it("settles every done agent from its line without leaving the open one", async () => {
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  await page.viewport(1440, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const parent = threadWithHistory("lead", 1);
  const [parser, linter, docs] = ["parser", "linter", "docs"].map((name) => ({
    ...threadWithHistory(name, 1),
    isolatedChild: { parent: parent.id, branch: "feat/" + name },
  }));
  const working = {
    ...parser!,
    runs: [runningRun(parser!.id, "parser-run-0", 1, "parser-user-0")],
  };
  using _environment = installFakeEnvironment([parent, working, linter!, docs!], {
    acceptCommands: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("Answer 0 for lead.", { exact: true })).toBeVisible();
  const group = page.getByRole("button", { name: "3 agents", exact: true });
  await expect.element(group).toBeVisible();
  (group.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  const doneLine = page.getByRole("button", { name: "2 done", exact: true });
  await expect.element(doneLine).toBeVisible();
  // The group line still has a live agent to show, so only the done line settles.
  expect(page.getByRole("button", { name: "Settle 2 done agents" }).elements()).toHaveLength(1);
  (doneLine.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  const linterRow = page.getByRole("button", { name: /^Thread linter · / });
  (linterRow.element() as HTMLElement).click();
  await vi.waitFor(() =>
    expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${linter!.id}`),
  );

  await userEvent.hover(doneLine);
  const settleAll = page.getByRole("button", { name: "Settle 2 done agents", exact: true });
  await expect.element(settleAll).toBeVisible();
  (settleAll.element() as HTMLButtonElement).click();
  await vi.waitFor(() =>
    expect(
      dispatchedCommands()
        .flatMap((command) => (command.type === "thread.settle" ? [command.threadId] : []))
        .toSorted(),
    ).toEqual([linter!.id, docs!.id].toSorted()),
  );
  await expect.element(doneLine).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "1 working · 2 settled", exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Thread parser · / })).toBeVisible();
  // The open agent stays open, and its settled line opens to keep it in view.
  await expect
    .element(page.getByRole("button", { name: "2 settled", exact: true }))
    .toHaveAttribute("aria-expanded", "true");
  await expect.element(linterRow).toBeVisible();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${linter!.id}`);
});

it("settles every agent from the group line once all are done", async () => {
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  await page.viewport(1440, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const parent = threadWithHistory("lead", 1);
  const children = ["parser", "linter"].map((name) => ({
    ...threadWithHistory(name, 1),
    isolatedChild: { parent: parent.id, branch: "feat/" + name },
  }));
  using _environment = installFakeEnvironment([parent, ...children], { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("Answer 0 for lead.", { exact: true })).toBeVisible();
  const group = page.getByRole("button", { name: "2 agents", exact: true });
  await expect.element(group).toBeVisible();
  // Until the agents load there is nothing to settle.
  expect(page.getByRole("button", { name: /^Settle \d+ done agents?$/ }).query()).toBeNull();
  (group.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  const groupLine = page.getByRole("button", { name: "2 done", exact: true });
  await expect.element(groupLine).toHaveAttribute("aria-expanded", "true");
  await userEvent.hover(groupLine);
  const settleAll = page.getByRole("button", { name: "Settle 2 done agents", exact: true });
  await expect.element(settleAll).toBeVisible();
  (settleAll.element() as HTMLButtonElement).click();
  await vi.waitFor(() =>
    expect(
      dispatchedCommands()
        .flatMap((command) => (command.type === "thread.settle" ? [command.threadId] : []))
        .toSorted(),
    ).toEqual(children.map((child) => child.id).toSorted()),
  );
  await expect.element(page.getByRole("button", { name: "2 settled", exact: true })).toBeVisible();
  expect(page.getByRole("button", { name: /^Settle \d+ done agents?$/ }).query()).toBeNull();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${parent.id}`);
});

it("settles and recovers a finished worktree agent from its row without opening it beside", async () => {
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  await page.viewport(1440, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  const parent = threadWithHistory("lead", 1);
  const children = ["parser", "linter"].map((name) => ({
    ...threadWithHistory(name, 1),
    isolatedChild: { parent: parent.id, branch: "feat/" + name },
  }));
  using _environment = installFakeEnvironment([parent, ...children], { acceptCommands: true });
  const removedWorktrees = vi.fn(() => Effect.never);
  using _removal = answerRpc(WS_METHODS.vcsRemoveWorktree, removedWorktrees);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    boringSidebarEnabled: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${parent.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText("Answer 0 for lead.", { exact: true })).toBeVisible();
  const group = page.getByRole("button", { name: "2 agents", exact: true });
  await expect.element(group).toBeVisible();
  (group.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  const key = (id: string) => `${ENVIRONMENT_ID}:${id}`;
  const action = (id: string) =>
    document.querySelector<HTMLButtonElement>(`[data-sidebar-action-for="${key(id)}"]`);
  // What the pointer would press at the center of a row's trailing action.
  const pressed = (button: HTMLElement | null) => {
    const rect = button!.getBoundingClientRect();
    return document
      .elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      ?.closest("button");
  };
  const label = (id: string) => action(id)?.getAttribute("aria-label");
  // Visiting the open thread dispatches too; only these change what a thread or its checkout keeps.
  const lifecycle = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "thread.settle" ||
      command.type === "thread.unsettle" ||
      command.type === "thread.archive" ||
      command.type === "thread.delete"
        ? [[command.type, command.threadId]]
        : [],
    );
  const parser = page.getByRole("button", { name: /^Thread parser · / });
  await expect.element(parser).toBeVisible();
  expect(page.getByRole("button", { name: "Open beside this thread" }).query()).toBeNull();

  // The coordinator's Settle stays the target under the pointer.
  const parentRow = document.querySelector<HTMLElement>(`[data-sidebar-row="${key(parent.id)}"]`);
  await userEvent.hover(parentRow!);
  const parentSettle = parentRow!.querySelector<HTMLElement>('[aria-label="Settle thread"]');
  expect(pressed(parentSettle)).toBe(parentSettle);

  // A finished agent's Done check gives way to Settle in the same place.
  await userEvent.hover(parser);
  await expect.element(page.elementLocator(action(children[0]!.id)!)).toBeVisible();
  expect(label(children[0]!.id)).toBe("Settle thread");
  const target = pressed(action(children[0]!.id));
  expect(target).toBe(action(children[0]!.id));
  target!.click();
  await vi.waitFor(() => expect(lifecycle()).toEqual([["thread.settle", children[0]!.id]]));
  // The settled agent leaves the list for the group's collapsed settled line.
  const settledLine = page.getByRole("button", { name: "1 settled", exact: true });
  await expect.element(settledLine).toHaveAttribute("aria-expanded", "false");
  await expect.element(parser).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "1 done · 1 settled", exact: true }))
    .toBeVisible();
  // The sibling, the coordinator and the route stay where they were.
  await expect.element(page.getByRole("button", { name: /^Thread linter · / })).toBeVisible();
  await expect.element(page.elementLocator(parentRow!)).toBeVisible();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${parent.id}`);

  (settledLine.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  await userEvent.hover(parser);
  expect(label(children[0]!.id)).toBe("Un-settle thread");
  pressed(action(children[0]!.id))!.click();
  await vi.waitFor(() => expect(lifecycle().at(-1)).toEqual(["thread.unsettle", children[0]!.id]));
  await expect.element(settledLine).not.toBeInTheDocument();
  await vi.waitFor(() => expect(label(children[0]!.id)).toBe("Settle thread"));

  // The keyboard reaches the same Settle from the agent's row.
  await commands.resetPointer();
  (page.getByRole("button", { name: /^Thread linter · / }).element() as HTMLElement).focus();
  await userEvent.keyboard("{Tab}");
  expect(document.activeElement).toBe(action(children[1]!.id));
  await userEvent.keyboard("{Enter}");
  // Neither agent's settle touched the coordinator, deleted a thread or removed a checkout.
  await vi.waitFor(() =>
    expect(lifecycle()).toEqual([
      ["thread.settle", children[0]!.id],
      ["thread.unsettle", children[0]!.id],
      ["thread.settle", children[1]!.id],
    ]),
  );

  // Settling the last active agent under a folded settled line folds the whole group.
  (settledLine.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(settledLine).toHaveAttribute("aria-expanded", "false");
  await userEvent.hover(parser);
  pressed(action(children[0]!.id))!.click();
  await vi.waitFor(() => expect(lifecycle().at(-1)).toEqual(["thread.settle", children[0]!.id]));
  const groupRow = () =>
    document.querySelector<HTMLElement>(`[data-sidebar-row="agents:${key(parent.id)}"]`);
  const linter = page.getByRole("button", { name: /^Thread linter · / });
  await vi.waitFor(() => expect(groupRow()?.getAttribute("aria-expanded")).toBe("false"));
  await expect.element(parser).not.toBeInTheDocument();
  await expect.element(linter).not.toBeInTheDocument();
  // Opening it lists the settled agents directly, without a second settled line.
  groupRow()!.focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(parser).toBeVisible();
  await expect.element(linter).toBeVisible();
  await expect.element(page.getByRole("button", { name: "2 settled", exact: true })).toBeVisible();
  expect(document.querySelector('[data-sidebar-row^="agents-settled:"]')).toBeNull();
  // Un-settling one keeps the other in view under its returning settled line.
  await userEvent.hover(parser);
  expect(label(children[0]!.id)).toBe("Un-settle thread");
  pressed(action(children[0]!.id))!.click();
  await vi.waitFor(() => expect(lifecycle().at(-1)).toEqual(["thread.unsettle", children[0]!.id]));
  await expect.element(settledLine).toHaveAttribute("aria-expanded", "true");
  await expect.element(linter).toBeVisible();
  expect(removedWorktrees).not.toHaveBeenCalled();
});
