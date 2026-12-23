import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import {
  EnvironmentId,
  IssueQueueId,
  IssueQueueNodeId,
  IssueTrackerKind,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type IssueQueue,
  type IssueQueuePreview,
  type IssueQueuePreviewInput,
  type IssueQueueTask,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import appCss from "~/index.css?inline";

const rpc = vi.hoisted(() => ({
  preview: null as unknown,
  queues: null as unknown,
  start: vi.fn(),
  act: vi.fn(),
}));

vi.mock(import("~/state/issues"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const command = (run: unknown) => ({ run, permissionAtom: () => allowed });
  return {
    ...actual,
    issueEnvironment: {
      ...actual.issueEnvironment,
      queuePreview: ((target: { input: unknown }) => ({ preview: target.input })) as never,
      queues: (() => ({ queues: true })) as never,
      startQueue: command(rpc.start) as never,
      actOnQueue: command(rpc.act) as never,
    },
  };
});
vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((atom: { preview?: unknown; queues?: true } | null) => ({
    data:
      atom?.preview !== undefined
        ? (rpc.preview as (input: unknown) => unknown)(atom.preview)
        : atom?.queues
          ? rpc.queues
          : null,
    dataUpdatedAt: 0,
    error: null,
    failure: null,
    isPending: false,
    isSuccess: true,
    refresh: () => undefined,
  })) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { run?: unknown }) => command.run ?? vi.fn()) as never,
}));
vi.mock(import("~/components/WorktreeBaseBranchPicker"), async (original) => ({
  ...(await original()),
  WorktreeBaseBranchPicker: (() => null) as never,
}));
vi.mock(import("~/components/studio/StudioModels"), async (original) => ({
  ...(await original()),
  useStudioModels: (() => ({
    steps: {
      entries: [{ instanceId: "codex", enabled: true, snapshot: {} }],
      options: () => new Map(),
    },
  })) as never,
}));
vi.mock(import("~/components/chat/ProviderModelPicker"), async (original) => ({
  ...(await original()),
  ProviderModelPicker: (({
    onInstanceModelChange,
  }: {
    onInstanceModelChange: (instanceId: string, model: string) => void;
  }) => (
    <button type="button" onClick={() => onInstanceModelChange("codex", "gpt-5.4")}>
      Pick a model
    </button>
  )) as never,
}));

import { render } from "../../../../test/render";
import { IssueQueueDialog } from "./IssueQueueDialog";
import { IssueQueuePanel } from "./IssueQueuePanel";

const environmentId = EnvironmentId.make("environment");
const projectId = ProjectId.make("project");
const github = IssueTrackerKind.make("github");
const id = (key: string) => IssueQueueNodeId.make(`owner/repo#${key}`);

const entry = (key: string): EnvironmentIssueEntry => ({
  environmentId,
  projectId,
  projectTitle: "Project",
  tracker: github,
  host: "github.com",
  scope: "owner/repo",
  key,
  displayKey: `#${key}`,
  title: `Issue ${key}`,
  url: `https://github.com/owner/repo/issues/${key}`,
  state: { category: "open", name: "Open" },
  author: null,
  assignees: [],
  labels: [],
  commentCount: 0,
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  closedAt: null,
});

/** GitHub says 1 and 2 wait for each other; the user's own links win over that. */
function previewOf(input: IssueQueuePreviewInput): IssueQueuePreview {
  const waitsFor = (key: string) =>
    input.issues.find((issue) => issue.key === key)?.waitsFor ?? [id(key === "1" ? "2" : "1")];
  const cycle = waitsFor("1").length > 0 && waitsFor("2").length > 0;
  return {
    baseBranch: "main",
    baseCommit: "a".repeat(40),
    nodes: input.issues.map(({ key }) => ({
      id: id(key),
      key,
      displayKey: `#${key}`,
      title: `Issue ${key}`,
      url: entry(key).url,
      state: { category: "open", name: "Open" },
      queued: true,
      waitsFor: waitsFor(key),
      waiting: null,
    })),
    problems: cycle ? [{ kind: "cycle", ids: [id("1"), id("2")] }] : [],
    fingerprint: cycle ? "cycle" : "checked",
  };
}

function setup(queues: ReadonlyArray<IssueQueue> = []) {
  // One answer per question, as the query atoms hold it.
  const answers = new Map<string, IssueQueuePreview>();
  rpc.preview = (input: IssueQueuePreviewInput) => {
    const key = JSON.stringify(input);
    const answer = answers.get(key) ?? previewOf(input);
    answers.set(key, answer);
    return answer;
  };
  rpc.queues = { queues };
  rpc.start.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  rpc.act.mockReset().mockResolvedValue(AsyncResult.success(undefined));
}

it("starts nothing until the cycle is resolved, a model is chosen and Start is pressed", async () => {
  setup();
  const onStarted = vi.fn();
  await using _screen = await render(
    <>
      {/* Unstyled, the dialog's own backdrop covers its buttons. */}
      <style>{appCss}</style>
      <IssueQueueDialog issues={[entry("1"), entry("2")]} onClose={vi.fn()} onStarted={onStarted} />
    </>,
  );
  const start = page.getByRole("button", { name: "Start 2 issues" });

  await expect.element(page.getByText(/#1, #2 wait for each other/)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Pick a model" }));
  await expect.element(start).toBeDisabled();

  await userEvent.click(page.getByRole("button", { name: "Stop #1 waiting for #2" }));
  await expect.element(start).toBeEnabled();
  expect(rpc.start).not.toHaveBeenCalled();

  await userEvent.click(start);
  await expect.poll(() => onStarted.mock.calls.length).toBe(1);
  expect(rpc.start).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: expect.objectContaining({
      baseBranch: "main",
      fingerprint: "checked",
      issues: [{ key: "1", waitsFor: [] }, { key: "2" }],
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    }),
  });
});

const task = (key: string, change: Partial<IssueQueueTask>): IssueQueueTask => ({
  id: id(key),
  key,
  displayKey: `#${key}`,
  title: `Issue ${key}`,
  url: entry(key).url,
  waitsFor: [],
  status: "waiting",
  waits: [],
  attempt: 1,
  threadId: null,
  branch: null,
  worktreePath: null,
  baseCommit: null,
  error: null,
  ...change,
});

it("shows why an issue waits and where another runs, and acts on the one pressed", async () => {
  const queue: IssueQueue = {
    id: IssueQueueId.make("queue-0001"),
    projectId,
    tracker: github,
    host: "github.com",
    scope: "owner/repo",
    baseBranch: "main",
    maxRunning: 2,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "approval-required",
    status: "active",
    error: null,
    tasks: [
      task("1", {
        status: "running",
        threadId: ThreadId.make("thread-1"),
        branch: "issue-1-queue",
        worktreePath: "/worktrees/issue-1",
        baseCommit: "b".repeat(40),
      }),
      task("2", {
        waitsFor: [id("1")],
        waits: [
          {
            id: id("1"),
            reason: "not-on-base",
            change: { number: 8, url: "https://example.test" },
          },
        ],
      }),
      task("3", { status: "failed", attempt: 2, error: "The agent stopped." }),
    ],
    external: [],
    createdAt: "2026-09-01T00:00:00Z",
  };
  setup([queue]);
  await using screen = await render(
    <IssueQueuePanel environmentId={environmentId} onOpenIssue={vi.fn()} />,
  );

  await expect
    .element(screen.getByText("Pull request #8 for #1 is merged, but its commit is not in main."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open thread" }))
    .toHaveAttribute("href", "/environment/thread-1");
  await expect.element(screen.getByTitle("/worktrees/issue-1")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Try #3 again" }));
  await expect.element(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "Pause" }));

  expect(rpc.act.mock.calls.map(([call]) => call.input)).toEqual([
    { queueId: "queue-0001", action: "retry-task", taskId: id("3"), attempt: 2 },
    { queueId: "queue-0001", action: "pause" },
  ]);
});
