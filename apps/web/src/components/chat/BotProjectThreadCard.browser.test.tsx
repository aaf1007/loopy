import {
  EnvironmentId,
  RuntimeRequestId,
  ThreadId,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  shells: new Map<string, unknown>(),
  openPullRequest: vi.fn(),
  authorized: true,
  enabled: true,
}));

vi.mock("../bots/useBots", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../bots/useBots")>()),
  useBots: () => ({
    data: state.authorized
      ? {
          bots: [
            {
              homeThreadId: ThreadId.make("home"),
              id: "bot",
              name: "Scout",
              avatar: "Scout",
              enabled: state.enabled,
            },
            { homeThreadId: null, id: "bolt", name: "Bolt", avatar: "Bolt", enabled: true },
          ],
        }
      : null,
  }),
}));

vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useQuietThreadShell: ((ref: { threadId: string } | null) =>
    ref === null ? null : (state.shells.get(ref.threadId) ?? null)) as never,
  useProject: ((ref: unknown) => (ref === null ? null : { title: "loopy" })) as never,
}));
vi.mock(import("../ThreadStatusIndicators"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadDisplayedPullRequest: ((
    _environmentId: unknown,
    thread: { linkedPullRequest?: { url: string; number: number } | null } | null,
  ) => ({
    status: null,
    url: thread?.linkedPullRequest?.url,
    number: thread?.linkedPullRequest?.number,
  })) as never,
}));
vi.mock(import("../../lib/openPullRequestLink"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOpenPrLink: () => state.openPullRequest,
}));

import { render } from "../../../test/render";
import { environmentThreadDetails } from "../../state/threads";
import { V2LifecycleRow } from "./V2LifecycleRow";

const environmentId = EnvironmentId.make("environment");
const pullRequestUrl = "https://github.com/example/app/pull/7";
const launchedThreads = [
  { id: "starting", title: "Set up CI", status: "starting" },
  { id: "working", title: "Fix login", status: "running" },
  { id: "question", title: "Pick a schema", status: "waiting", hasPendingUserInput: true },
  { id: "approval", title: "Run migrations", status: "running", hasPendingApprovals: true },
  { id: "failed", title: "Bump deps", status: "failed", lastError: "Usage limit reached." },
  { id: "done", title: "Add retries", status: "completed", pullRequest: true },
] as const;

function setupShells(assignee?: string) {
  state.shells.clear();
  state.authorized = true;
  state.enabled = true;
  state.openPullRequest.mockReset();
  state.openPullRequest.mockImplementation((event: Event) => event.preventDefault());
  state.shells.set("home", { bot: { id: "bot", home: true, revision: 1, projectId: null } });
  state.shells.set("project-chat", {});
  for (const thread of launchedThreads) {
    state.shells.set(thread.id, {
      title: thread.title,
      source: { pendingRuntimeRequest: null },
      projectId: "project:loopy",
      ...(assignee && { bot: { id: assignee, home: false, projectId: "project:loopy" } }),
      runtime: {
        status: thread.status,
        lastError: "lastError" in thread ? thread.lastError : null,
      },
      hasPendingUserInput: "hasPendingUserInput" in thread,
      hasPendingApprovals: "hasPendingApprovals" in thread,
      deletedAt: null,
      linkedPullRequest: "pullRequest" in thread ? { url: pullRequestUrl, number: 7 } : null,
    });
  }
}

/** Created-thread summary cards as a chat shows them after its run's final message. */
const createdThreadCards = (
  parent: string,
  onOpen: (threadId: ThreadId, environmentId?: EnvironmentId) => void,
) => (
  <div className="flex w-[560px] flex-col gap-2 bg-background p-4">
    {[...launchedThreads, { id: "gone", title: "Earlier thread" }].map((thread) => (
      <V2LifecycleRow
        key={thread.id}
        item={
          {
            type: "thread_created",
            id: `card:${thread.id}`,
            threadId: ThreadId.make(parent),
            targetThreadId: ThreadId.make(thread.id),
            title: thread.title,
            status: "completed",
          } as unknown as OrchestrationV2TurnItem
        }
        environmentId={environmentId}
        resourceSummary
        runs={[]}
        onOpenThread={onOpen}
      />
    ))}
  </div>
);

it("shows how each project thread launched from Home is doing", async () => {
  setupShells();
  await using screen = await render(createdThreadCards("home", () => {}));
  for (const label of [
    "Starting",
    "Working",
    "Needs your answer",
    "Needs approval",
    "Failed",
    "Done",
  ]) {
    await expect.element(screen.getByText(label, { exact: true })).toBeVisible();
  }
  await expect.element(screen.getByText("Usage limit reached.")).toBeVisible();
  await expect.element(screen.getByText("loopy").first()).toBeVisible();
  await expect.element(screen.getByText("Earlier thread")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Project thread unavailable")).toBeVisible();
});

it("opens a launched thread and its pull request", async () => {
  setupShells();
  const opened = vi.fn();
  await using screen = await render(createdThreadCards("home", opened));
  const links = screen.getByRole("button", { name: "Open in Code" });
  expect(links.elements()).toHaveLength(launchedThreads.length);
  const row = links.nth(1);
  await expect.element(row).toHaveAccessibleDescription(/Scout.*loopy.*Fix login.*Working/s);
  await expect.element(row.getByRole("img", { name: "Project folder" })).toBeVisible();
  await row.click();
  expect(opened).toHaveBeenCalledExactlyOnceWith("working", environmentId);
  const link = screen.getByRole("link", { name: "#7" });
  await expect.element(link).toHaveAttribute("href", pullRequestUrl);
  await link.click();
  expect(state.openPullRequest).toHaveBeenCalledWith(expect.anything(), pullRequestUrl);
  state.authorized = false;
  await screen.rerender(createdThreadCards("home", () => {}));
  await expect.element(link).not.toBeInTheDocument();
  await expect.element(screen.getByText("Fix login")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Usage limit reached.")).not.toBeInTheDocument();
  expect(links.elements()).toHaveLength(0);
});

it("puts the assigned agent and result on the same accessible open control", async () => {
  setupShells("bolt");
  await using screen = await render(createdThreadCards("home", () => {}));
  const open = screen.getByRole("button", { name: "Open in Code" }).nth(1);
  await expect.element(open).toHaveAccessibleDescription(/Bolt.*loopy.*Fix login.*Working/s);
  await expect.element(open.getByText("Fix login")).toBeVisible();
  await expect.element(open.getByRole("img", { name: "Project folder" })).not.toBeInTheDocument();
});

it("hides another project's result when the coding agent is disabled", async () => {
  setupShells();
  state.shells.set("project-chat", {
    id: "project-chat",
    projectId: "project:cue",
    bot: { id: "bot", home: false, projectId: "project:cue" },
  });
  await using screen = await render(createdThreadCards("project-chat", () => {}));
  const open = screen.getByRole("button", { name: "Open in Code" });
  expect(open.elements()).toHaveLength(launchedThreads.length);
  state.enabled = false;
  await screen.rerender(createdThreadCards("project-chat", () => {}));
  expect(open.elements()).toHaveLength(0);
  await expect.element(screen.getByText("Fix login")).not.toBeInTheDocument();
});

it("keeps the plain card for threads created outside a bot's Home", async () => {
  setupShells();
  await using screen = await render(createdThreadCards("project-chat", () => {}));
  await expect.element(screen.getByRole("button", { name: "Open Fix login" })).toBeVisible();
  await expect.element(screen.getByText("Working", { exact: true })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("link", { name: "#7" })).not.toBeInTheDocument();
});

it("previews the current project question and keeps private requests in their thread", async () => {
  setupShells();
  const requestId = RuntimeRequestId.make("select-version");
  const requests = Atom.make({
    approvals: [],
    userInputs: [
      {
        requestId,
        createdAt: "2026-12-17T00:00:00Z",
        responseCapability: "live" as const,
        dismissible: false,
        questions: [
          {
            id: "version",
            header: "Version",
            question: "Which schema version should I use?",
            options: [],
            multiSelect: false,
          },
        ],
      },
    ],
  });
  using details = vi
    .spyOn(environmentThreadDetails, "pendingRequestsAtom")
    .mockReturnValue(requests);
  const waiting = (userOnly: boolean) => ({
    projectId: "project:loopy",
    deletedAt: null,
    hasPendingUserInput: true,
    source: { pendingRuntimeRequest: { id: requestId, userOnly } },
  });
  state.shells.set("question", waiting(false));
  state.shells.set("approval", waiting(true));
  await using screen = await render(createdThreadCards("home", () => {}));
  const preview = screen.getByText("Which schema version should I use?");
  await expect.element(preview).toBeVisible();
  expect(details.mock.calls.map(([ref]) => ref.threadId)).toEqual(["question"]);
  state.shells.set("question", waiting(true));
  await screen.rerender(createdThreadCards("home", () => {}));
  await expect.element(preview).not.toBeInTheDocument();
});
