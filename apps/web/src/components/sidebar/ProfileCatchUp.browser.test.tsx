import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { type EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { PROJECT_PROFILES_KEY } from "../../projectProfileStorage";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { makeThreadFixture } from "../../test-fixtures";
import { useUiStateStore } from "../../uiStateStore";
import { ProfileCatchUp } from "./ProfileCatchUp";
import { readProfileActivity } from "./profileVisits";

vi.mock("../../state/threads", async (original) => ({
  ...(await original<typeof import("../../state/threads")>()),
  environmentThreadShells: {
    quietThreadShellsAtom: Atom.make([]).pipe(Atom.keepAlive),
    delegatedUnderParentAtom: Atom.make(new Set()),
  },
}));
vi.mock("../../state/projects", async (original) => ({
  ...(await original<typeof import("../../state/projects")>()),
  environmentProjects: { projectsAtom: Atom.make(projectProfileFixtures().projects) },
}));
vi.mock("../../state/shell", async (original) => ({
  ...(await original<typeof import("../../state/shell")>()),
  liveShellEnvironmentIdsAtom: Atom.make(new Set()).pipe(Atom.keepAlive),
}));
vi.mock("../../state/environments", async (original) => ({
  ...(await original<typeof import("../../state/environments")>()),
  readPrimaryEnvironmentId: () => projectProfileFixtures().local,
}));

function setup() {
  const { local, remote, app, work, home } = projectProfileFixtures();
  const previous = useUiStateStore.getState();
  const entries = [
    PROJECT_PROFILES_KEY,
    "t3code:profile-visit:v1:work",
    "t3code:profile-visit:v1:home",
  ].map((key) => [key, localStorage.getItem(key)] as const);
  for (const [key] of entries) localStorage.removeItem(key);
  useUiStateStore.setState({ projectProfiles: [], activeProjectProfileId: null });
  const dispatch = previous.dispatchProjectProfile;
  dispatch({ type: "create", profile: work });
  dispatch({ type: "create", profile: home });
  const setThreads = (threads: readonly EnvironmentThreadShell[]) =>
    appAtomRegistry.set(
      environmentThreadShells.quietThreadShellsAtom as Atom.Writable<
        readonly EnvironmentThreadShell[]
      >,
      threads,
    );
  const connect = (...ids: EnvironmentId[]) =>
    appAtomRegistry.set(
      liveShellEnvironmentIdsAtom as Atom.Writable<ReadonlySet<EnvironmentId>>,
      new Set(ids),
    );
  connect(local, remote);
  const waiting = Object.freeze(
    makeThreadFixture({
      environmentId: local,
      projectId: app.id,
      title: "Publish draft",
      hasPendingApprovals: true,
    }),
  );
  const done = makeThreadFixture({
    environmentId: local,
    projectId: app.id,
    id: ThreadId.make("done"),
    title: "Prepare release",
    latestRun: {
      runId: RunId.make("run"),
      status: "completed",
      requestedAt: null,
      startedAt: null,
      completedAt: new Date(3000).toISOString(),
      assistantMessageId: null,
    },
  });
  setThreads([waiting]);
  return {
    waiting,
    done,
    connect,
    setThreads,
    work,
    home,
    local,
    remote,
    select: (id: string | null) => dispatch({ type: "select", id }),
    [Symbol.dispose]() {
      useUiStateStore.setState(previous, true);
      for (const [key, value] of entries) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    },
  };
}

it("offers one review across two windows, dismisses by keyboard, and revalidates before jumping", async () => {
  using clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  using fixture = setup();
  const { work, home, waiting, done, select, setThreads } = fixture;
  const navigate = vi.fn();
  await using screen = await render(<ProfileCatchUp navigate={navigate} />);
  await act(() => select(work.id));
  expect(screen.container.textContent).toBe("");
  clock.mockReturnValue(2000);
  await act(() => select(home.id));
  setThreads([waiting, done]);
  clock.mockReturnValue(4000);
  readProfileActivity(work);
  await act(() => select(work.id));
  const review = screen.getByRole("button", { name: "Review changes" });
  await expect.element(review).toBeVisible();
  await using second = await render(<ProfileCatchUp navigate={navigate} />);
  await expect.element(second.getByRole("button", { name: "While you were away" })).toBeVisible();
  expect(second.container.textContent).not.toContain("Review changes");
  await second.unmount();
  const before = useUiStateStore.getState().threadLastVisitedAtById;
  review.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Prepare release")).toBeVisible();
  await expect.element(page.getByText("Pending Approval")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  const reopen = screen.getByRole("button", { name: "While you were away" });
  await expect.element(reopen).toHaveFocus();
  expect(useUiStateStore.getState().threadLastVisitedAtById).toBe(before);
  expect(waiting.hasPendingApprovals).toBe(true);
  expect(navigate).not.toHaveBeenCalled();
  await userEvent.keyboard("{Enter}");
  const jump = page.getByRole("button", { name: "Jump to next action" });
  await expect.element(jump).toBeVisible();
  localStorage.setItem(PROJECT_PROFILES_KEY, JSON.stringify([{ ...work, projectKeys: [] }, home]));
  await jump.click();
  expect(navigate).not.toHaveBeenCalled();
  localStorage.setItem(PROJECT_PROFILES_KEY, JSON.stringify([work, home]));
  await act(() => setThreads([{ ...waiting, hasPendingApprovals: false }, done]));
  await expect.element(jump).not.toBeInTheDocument();
  await page.getByRole("button", { name: /Prepare release/ }).click();
  expect(navigate).toHaveBeenCalledExactlyOnceWith({
    environmentId: done.environmentId,
    threadId: done.id,
  });
});

it("preserves the departure over a restart and backfills only the original interval on reconnect", async () => {
  using clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  using fixture = setup();
  const { work, local, remote, done, select, setThreads, connect } = fixture;
  const navigate = vi.fn();
  await using screen = await render(<ProfileCatchUp navigate={navigate} />);
  await act(() => select(work.id));
  clock.mockReturnValue(2000);
  await act(() => window.dispatchEvent(new Event("pagehide")));
  await screen.unmount();
  connect(local);
  const remoteDone = { ...done, environmentId: remote };
  setThreads([remoteDone]);
  clock.mockReturnValue(4000);
  await using restarted = await render(<ProfileCatchUp navigate={navigate} />);
  await restarted.getByRole("button", { name: "While you were away" }).click();
  await expect.element(page.getByText(/Some activity is unavailable/)).toBeVisible();
  clock.mockReturnValue(6000);
  const later = {
    ...done,
    id: ThreadId.make("new"),
    title: "After return",
    latestRun: { ...done.latestRun!, completedAt: new Date(5000).toISOString() },
  };
  await act(() => {
    setThreads([remoteDone, remoteDone, later]);
    connect(local, remote);
  });
  await expect.element(page.getByText("Prepare release")).toBeVisible();
  expect(page.getByText("After return").query()).toBeNull();
  expect(navigate).not.toHaveBeenCalled();
});

it("records quick switches in order even when React batches them and never navigates on return", async () => {
  using clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  using fixture = setup();
  const { work, home, waiting, done, select, setThreads } = fixture;
  const navigate = vi.fn();
  await using screen = await render(<ProfileCatchUp navigate={navigate} />);
  await act(() => {
    select(work.id);
    clock.mockReturnValue(2000);
    select(home.id);
    setThreads([waiting, done]);
    clock.mockReturnValue(4000);
    select(work.id);
  });
  await screen.getByRole("button", { name: "Review changes" }).click();
  await expect.element(page.getByText("Prepare release")).toBeVisible();
  expect(navigate).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Jump to next action" }).click();
  expect(navigate).toHaveBeenCalledExactlyOnceWith({
    environmentId: waiting.environmentId,
    threadId: waiting.id,
  });
});
