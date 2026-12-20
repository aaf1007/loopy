import { Atom } from "effect/reactivity";
import {
  EnvironmentId,
  ProjectId,
  type StudioStep,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowRunReference,
  type WorkflowRunsSnapshot,
  type WorkflowStep,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page as browserPage, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import type { WorkflowPaneTab } from "./workflowPane.logic";
import { WorkflowRunsView, type WorkflowOpenTarget } from "./WorkflowRunsView";

const environmentId = EnvironmentId.make("laptop");
const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute)).toISOString();
const run = (fields: Partial<WorkflowRun> & Pick<WorkflowRun, "runId" | "title">): WorkflowRun => ({
  workflow: "release",
  version: 1,
  status: "running",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: at(0),
  updatedAt: at(5),
  endedAt: null,
  ...fields,
});
const step = (
  fields: Partial<WorkflowStep> & Pick<WorkflowStep, "name" | "kind">,
): WorkflowStep => ({
  status: "completed",
  attempts: 1,
  detail: null,
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: at(0),
  endedAt: at(0),
  ...fields,
});

const node = (
  id: string,
  kind: StudioStep["kind"],
  name: string,
  fields: Partial<StudioStep> = {},
): StudioStep => ({
  id,
  kind,
  name,
  position: { x: 0, y: 0 },
  text: "",
  detail: "",
  first: "",
  second: "",
  ...fields,
});

const state = vi.hoisted(() => ({
  live: { query: "live" },
  snapshot: { workflows: [], runs: [], questions: [] } as {
    workflows: ReadonlyArray<unknown>;
    runs: ReadonlyArray<unknown>;
    questions: ReadonlyArray<unknown>;
  },
  steps: {} as Record<string, ReadonlyArray<unknown>>,
  references: {} as Record<string, ReadonlyArray<unknown>>,
  commands: [] as Array<readonly [label: string | undefined, input: unknown]>,
  permitted: true,
  detailError: null as string | null,
  definitions: { query: "definitions" },
  files: [] as ReadonlyArray<{ readonly name: string; readonly workflows: ReadonlyArray<string> }>,
  snapshots: {} as Record<string, unknown>,
  projects: [] as ReadonlyArray<unknown>,
}));
const canOperate = Atom.make(true);
const cannotOperate = Atom.make(false);

function setup(
  given: Omit<WorkflowRunsSnapshot, "workflows"> & Partial<Pick<WorkflowRunsSnapshot, "workflows">>,
  steps: Record<string, ReadonlyArray<WorkflowStep>> = {},
  references: Record<string, ReadonlyArray<WorkflowRunReference>> = {},
) {
  state.snapshot = { workflows: [], ...given };
  state.steps = steps;
  state.references = references;
  state.commands = [];
  state.permitted = true;
  state.detailError = null;
  state.files = [];
  state.snapshots = {};
  state.projects = [];
}

const environment = { environmentId, label: "Laptop" };

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const permissionAtom = () => (state.permitted ? canOperate : cannotOperate);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      workflowsLive: (() => state.live) as never,
      workflowRun: ((target: { readonly input: { readonly runId: string } }) =>
        target.input) as never,
      workflowDefinition: (() => state.definitions) as never,
      studioInspect: ((target: { readonly input: { readonly runId: string } }) => ({
        inspect: target.input.runId,
      })) as never,
      answerWorkflowQuestion: {
        ...actual.serverEnvironment.answerWorkflowQuestion,
        permissionAtom,
      },
      resumeWorkflowRun: { ...actual.serverEnvironment.resumeWorkflowRun, permissionAtom },
      cancelWorkflowRun: { ...actual.serverEnvironment.cancelWorkflowRun, permissionAtom },
      workflowBatchRetry: { ...actual.serverEnvironment.workflowBatchRetry, permissionAtom },
    },
  };
});
// Stands in for the live list, one run's detail, a visual run's graph and the definition files,
// which the mocked atoms above name.
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((request: { readonly runId?: string; readonly inspect?: string }) => ({
    data:
      request === state.live
        ? state.snapshot
        : request === state.definitions
          ? { files: state.files }
          : request?.inspect !== undefined
            ? (state.snapshots[request.inspect] ?? null)
            : state.detailError !== null
              ? null
              : {
                  run:
                    (state.snapshot.runs as ReadonlyArray<WorkflowRun>).find(
                      (candidate) => candidate.runId === request.runId,
                    ) ?? null,
                  steps: state.steps[request.runId ?? ""] ?? [],
                  references: state.references[request.runId ?? ""] ?? [],
                },
    error: request?.runId === undefined ? null : state.detailError,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((_command: unknown, options: { readonly label: string }) =>
    (value: { readonly input: unknown }) => {
      state.commands.push([options.label, value.input]);
      return Promise.resolve({
        _tag: "Success",
        value: options.label === "workflow batch retry" ? "retry" : undefined,
      });
    }) as never,
}));
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: (() => state.projects) as never,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: ((id: EnvironmentId | null) =>
    id === environmentId ? environment : null) as never,
}));
// The chat's renderer loads its highlighter; a question's body only has to reach the page.
vi.mock("../ChatMarkdown", () => ({
  default: ({ text }: { readonly text: string }) => <div>{text}</div>,
}));

const question: WorkflowQuestion = {
  runId: "ship",
  name: "approve",
  request: {
    title: "Ship release 1.2?",
    choices: ["Ship", "Hold"],
    data: { body: "The diff touches the installer." },
  },
  askedAt: at(4),
  thread: { threadId: "thread-9", environmentId: null },
};

const issue101: WorkflowRunReference = {
  kind: "issue",
  key: "i101",
  address: { projectId: "p1", tracker: "github", scope: "me/app", key: "101" },
  title: "Wrong minutes",
  url: "https://github.com/me/app/issues/101",
  state: "open",
  steps: ["triage"],
  origin: "trigger",
};

/** Wide enough for the list and the run side by side; put back when the test ends. */
async function desktop() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  await browserPage.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => browserPage.viewport(width, height) };
}

const page = (
  selectedRunId: string | null = null,
  on: {
    readonly select?: (runId: string | null) => void;
    readonly thread?: () => void;
    readonly reference?: () => void;
  } = {},
  shownTab: WorkflowPaneTab | null = null,
) => (
  <WorkflowRunsView
    environmentId={environmentId}
    selectedRunId={selectedRunId}
    paneOpen={shownTab !== null}
    shownTab={shownTab}
    onSelect={on.select ?? vi.fn()}
    onOpenThread={on.thread ?? vi.fn()}
    onOpenReference={on.reference ?? vi.fn()}
    onOpenDefinitions={vi.fn()}
  />
);

describe("WorkflowRunsView", () => {
  it("opens on the question that waits, and answers it with the reason given", async () => {
    setup(
      {
        runs: [
          run({ runId: "busy", title: "Nightly sync" }),
          run({ runId: "ship", title: "Release 1.2", status: "waiting", detail: "approve" }),
        ],
        questions: [question],
      },
      { ship: [step({ name: "approve", kind: "ask", status: "running", endedAt: null })] },
    );
    const thread = vi.fn();
    await using _desktop = await desktop();
    await using screen = await render(page(null, { thread }));

    // Every run is listed, what waits on a person first, and the run that asks is the one shown.
    const runs = screen.getByRole("navigation", { name: "Workflow runs" });
    await expect.element(runs.getByRole("listitem").first()).toMatchTextContent(/Release 1\.2/);
    await expect.element(runs.getByRole("button", { name: /Nightly sync/ })).toBeVisible();
    await expect.element(runs).toMatchTextContent("Asks: Ship release 1.2?");
    await expect.element(screen.getByText("The diff touches the installer.")).toBeVisible();
    // Narrowed to what needs approval, the run under way leaves the list.
    await screen.getByRole("combobox", { name: "Status" }).click();
    await browserPage.getByRole("option", { name: /Needs approval\s*1/ }).click();
    await expect
      .element(runs.getByRole("button", { name: /Nightly sync/ }))
      .not.toBeInTheDocument();

    await screen.getByRole("button", { name: "Ask the agent first" }).click();
    expect(thread).toHaveBeenCalledWith("ship", { threadId: "thread-9", environmentId: null });

    await screen.getByRole("button", { name: "Add a reason" }).click();
    await userEvent.fill(
      screen.getByRole("textbox", { name: "Reason for Ship release 1.2?" }),
      "  Too risky today ",
    );
    await screen.getByRole("button", { name: "Hold", exact: true }).click();

    await vi.waitFor(() =>
      expect(state.commands).toEqual([
        [
          "workflow answer",
          { runId: "ship", name: "approve", choice: "Hold", reason: "Too risky today" },
        ],
      ]),
    );
  });

  it("answers a question whose steps did not load, and says a linked run is not here", async () => {
    setup({
      runs: [run({ runId: "ship", title: "Release 1.2", status: "waiting", detail: "approve" })],
      questions: [question],
    });
    state.detailError = "The server did not answer.";
    await using _desktop = await desktop();
    {
      await using screen = await render(page("ship"));
      await expect.element(screen.getByText("The server did not answer.")).toBeVisible();
      await screen.getByRole("button", { name: "Ship", exact: true }).click();
      await vi.waitFor(() =>
        expect(state.commands).toEqual([
          ["workflow answer", { runId: "ship", name: "approve", choice: "Ship" }],
        ]),
      );
    }

    // A link to a run this environment does not have never shows another run in its place.
    const select = vi.fn();
    await using screen = await render(page("gone", { select }));
    await expect.element(screen.getByText("This run is not here")).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Ship", exact: true }))
      .not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Back to the runs" }).click();
    expect(select).toHaveBeenCalledWith(null);
  });

  it("says a linked run is not here where nothing has run yet", async () => {
    setup({ runs: [], questions: [] });
    const select = vi.fn();
    await using screen = await render(page("gone", { select }));
    await expect.element(screen.getByText("This run is not here")).toBeVisible();
    await screen.getByRole("button", { name: "Back to the runs" }).click();
    expect(select).toHaveBeenCalledWith(null);
  });

  it("turns the answers off for a session that may not operate", async () => {
    setup({
      runs: [run({ runId: "ship", title: "Release 1.2", status: "waiting" })],
      questions: [question],
    });
    state.permitted = false;
    await using _desktop = await desktop();
    await using screen = await render(page());

    await expect.element(screen.getByRole("button", { name: "Ship", exact: true })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Hold", exact: true })).toBeDisabled();
  });

  it("says why a run paused at the step that failed, and resumes it", async () => {
    setup(
      {
        runs: [
          run({
            runId: "sync",
            title: "Sync labels",
            status: "paused",
            detail: "apply: 503",
            pauses: 1,
          }),
        ],
        questions: [],
      },
      {
        sync: [
          // A failure the workflow caught and went on from is not where it paused.
          step({ name: "lint", kind: "step", status: "failed", endedAt: at(1), detail: "lint" }),
          step({ name: "fetch", kind: "step", startedAt: at(1), endedAt: at(1) }),
          step({
            name: "apply",
            kind: "agent",
            status: "failed",
            attempts: 3,
            detail: "503",
            threadId: "thread-apply",
            startedAt: at(2),
            endedAt: at(3),
          }),
        ],
      },
    );
    await using _desktop = await desktop();
    await using screen = await render(page());

    const why = screen.getByRole("region", { name: "Why it paused" });
    await expect.element(why).toMatchTextContent(/Paused at apply.*3rd try.*waits for you/);
    await expect.element(why).toMatchTextContent("503");
    // The failed agent's transcript is there to read before choosing.
    await expect.element(screen.getByRole("button", { name: "Transcript" })).toBeVisible();
    await expect.element(screen.getByText("Paused at lint")).not.toBeInTheDocument();
    await why.getByRole("button", { name: "Resume" }).click();

    await vi.waitFor(() =>
      expect(state.commands).toEqual([["workflow resume", { runId: "sync" }]]),
    );
  });

  it("draws a finished run as a flow, and shows the step that is picked", async () => {
    setup(
      {
        runs: [
          run({
            runId: "fix",
            title: "#101 Wrong minutes",
            status: "completed",
            result: "merged as ba6ac7",
            endedAt: at(12),
          }),
        ],
        questions: [],
      },
      {
        fix: [
          step({ name: "load", kind: "step" }),
          step({ name: "existing-prs", kind: "step" }),
          step({
            name: "triage",
            kind: "agent",
            endedAt: at(3),
            threadId: "thread-1",
            said: "Reproduced on main.",
            result: { kind: "bug", reproduced: true },
          }),
          step({
            name: "implement",
            kind: "agent",
            startedAt: at(3),
            endedAt: at(10),
            threadId: "thread-2",
            environmentId: "build-box",
          }),
          step({
            name: "approve",
            kind: "ask",
            startedAt: at(10),
            endedAt: at(11),
            result: { choice: "Fix it", reason: "It hits everyone on Windows" },
          }),
        ],
      },
      { fix: [issue101] },
    );
    const thread = vi.fn();
    const reference = vi.fn();
    await using screen = await render(page("fix", { thread, reference }, { thread: "thread-1" }));

    // A finished run opens on how it ended; the flow has a node for each step that mattered.
    const happened = screen.getByRole("region", { name: "What happened" });
    await expect.element(happened).toMatchTextContent(/Finished.*merged as ba6ac7/);
    const flow = screen.getByRole("navigation", { name: "Steps so far" });
    await expect
      .element(flow)
      .toMatchTextContent(/load · existing-prs.*triage.*Reproduced on main\..*implement.*approve/);

    await flow.getByRole("button", { name: /triage/ }).click();
    const triage = screen.getByRole("region", { name: "triage" });
    await expect.element(triage).toMatchTextContent(/3m 0s.*Reproduced on main\..*kind.*bug/);
    // Its thread is the one open beside the run, and the button says so.
    const transcript = triage.getByRole("button", { name: "Transcript" });
    await expect.element(transcript).toHaveAttribute("aria-pressed", "true");
    await transcript.click();
    expect(thread).toHaveBeenCalledWith("fix", { threadId: "thread-1", environmentId: null });
    // What the run touched is under its title, by number alone when the title already says it.
    // It opens beside the run.
    const touched = screen.getByRole("list", { name: "What the run touched" });
    const onRun = touched.getByRole("button", { name: "#101 Wrong minutes" });
    await expect.element(onRun).toMatchTextContent(/^#101$/);
    await onRun.click();
    expect(reference).toHaveBeenCalledWith("fix", issue101);
    // This client is not connected to the linked environment, so there is nothing to open.
    await flow.getByRole("button", { name: /implement/ }).click();
    await expect
      .element(screen.getByRole("region", { name: "implement" }))
      .toMatchTextContent("Thread on build-box");
    await flow.getByRole("button", { name: /approve/ }).click();
    await expect
      .element(screen.getByRole("region", { name: "approve" }))
      .toMatchTextContent("You said Fix it: It hits everyone on Windows");
    await flow.getByRole("button", { name: /load · existing-prs/ }).click();
    await expect
      .element(screen.getByRole("region", { name: "Quick steps" }))
      .toMatchTextContent("loadexisting-prs");
    await expect
      .element(screen.getByRole("button", { name: "Cancel run" }))
      .not.toBeInTheDocument();
  });

  it("opens an invoked run from its parent's story", async () => {
    setup(
      {
        runs: [
          run({ runId: "rel", title: "Release 1.3", status: "waiting", detail: "check" }),
          run({ runId: "chk", title: "Check web", parentRunId: "rel", parentStep: "check" }),
        ],
        questions: [],
      },
      {
        rel: [
          step({ name: "check/start", kind: "step" }),
          step({ name: "check", kind: "wait", status: "running", endedAt: null }),
        ],
      },
    );
    const select = vi.fn();
    await using screen = await render(page("rel", { select }));

    const invoked = screen.getByRole("region", { name: "Check web" });
    await invoked.getByRole("button", { name: "Open run" }).click();
    expect(select).toHaveBeenCalledWith("chk");
  });

  it("narrows the list by status, one workflow at a time", async () => {
    setup({
      workflows: [
        { name: "release", version: 1, triggers: ["webhook tags"] },
        { name: "report", version: 1, triggers: ["daily at 09:00"] },
      ],
      runs: [
        run({ runId: "rel", title: "Release 1.3" }),
        run({ runId: "old", title: "Release 1.2", status: "completed", endedAt: at(3) }),
      ],
      questions: [],
    });
    await using _desktop = await desktop();
    await using screen = await render(page());

    const runs = screen.getByRole("navigation", { name: "Workflow runs" });
    await expect.element(runs.getByRole("button", { name: /Release 1\.3/ })).toBeVisible();
    await expect.element(runs.getByRole("button", { name: /Release 1\.2/ })).toBeVisible();
    const status = screen.getByRole("combobox", { name: "Status" });
    await status.click();
    await browserPage.getByRole("option", { name: /Completed\s*1/ }).click();
    await expect
      .element(runs.getByRole("button", { name: /Release 1\.3/ }))
      .not.toBeInTheDocument();
    await expect.element(runs.getByRole("button", { name: /Release 1\.2/ })).toBeVisible();
    await status.click();
    await browserPage.getByRole("option", { name: /Failed\s*0/ }).click();
    await expect.element(runs).toMatchTextContent("Nothing has failed.");
    await status.click();
    await browserPage.getByRole("option", { name: /All runs/ }).click();

    // A workflow that has not run is still there to be picked, with what starts it.
    await screen.getByRole("combobox", { name: "Workflow" }).click();
    await screen.getByRole("option", { name: "report" }).click();
    await expect.element(screen.getByText("Starts on daily at 09:00")).toBeVisible();
    await expect.element(runs).toMatchTextContent("Has not run yet.");
  });

  describe("with visual and code workflows", () => {
    const project = ProjectId.make("app");
    const graph = {
      nodes: [
        node("start", "trigger", "Start"),
        node("gate", "approval", "Start the work?", { first: "Proceed", second: "Decline" }),
      ],
      links: [{ from: "start", to: "gate", port: "next" as const }],
    };
    const gate = "2 · Start the work? [1.2]";
    const visual = run({
      runId: "vis",
      title: "Review",
      workflow: "Loopy Studio",
      status: "waiting",
      updatedAt: at(9),
      studio: { projectId: project, workflowId: "review", revision: 3, snapshotId: "snap" },
    });
    const nightly = run({
      runId: "night",
      title: "Nightly 4",
      workflow: "nightly",
      source: "schedule",
      status: "completed",
      endedAt: at(4),
    });
    const approval: WorkflowQuestion = {
      runId: "vis",
      name: gate,
      request: {
        title: "Start the work?",
        choices: ["Proceed", "Decline"],
        data: { body: "Fix the flaky test." },
      },
      askedAt: at(2),
      thread: null,
    };
    function mixed() {
      setup(
        {
          workflows: [{ name: "nightly", version: 1, triggers: ["daily at 02:00"] }],
          runs: [visual, nightly],
          questions: [approval],
        },
        {
          vis: [
            step({ name: "1 · Start [1.1]", kind: "step", startedAt: at(1), endedAt: at(1) }),
            step({ name: gate, kind: "ask", status: "running", startedAt: at(2), endedAt: null }),
          ],
        },
      );
      state.projects = [{ environmentId, id: project, title: "Web app" }];
      state.snapshots = {
        vis: {
          request: "Fix the flaky test.",
          documents: [
            {
              id: "review",
              name: "Review",
              revision: 3,
              archived: false,
              updatedAt: 1,
              format: 1,
              graph,
            },
          ],
        },
      };
      state.files = [{ name: "nightly.ts", workflows: ["nightly@1"] }];
    }
    const view = (
      selectedRunId: string | null,
      open: (target: WorkflowOpenTarget) => void,
      defaultProjectId?: string,
    ) => (
      <WorkflowRunsView
        environmentId={environmentId}
        selectedRunId={selectedRunId}
        paneOpen={false}
        shownTab={null}
        onSelect={vi.fn()}
        onOpenThread={vi.fn()}
        onOpenReference={vi.fn()}
        onOpenDefinitions={vi.fn()}
        defaultProjectId={defaultProjectId}
        onOpenWorkflow={open}
      />
    );

    it("shows each destination, links to the saved source and retries only the failed project", async () => {
      const batch = {
        batchId: "team-123",
        profileName: "Team",
        index: 0,
        count: 2,
        attempt: 0,
        target: { environmentId, projectId: ProjectId.make("api"), title: "API", host: "Laptop" },
      };
      const linked = {
        ...batch,
        index: 1,
        target: { ...batch.target, environmentId: EnvironmentId.make("vps"), host: "VPS" },
      };
      setup({
        runs: [
          {
            ...visual,
            runId: "done",
            status: "completed",
            endedAt: at(5),
            studio: { ...visual.studio!, batch },
          },
          {
            ...visual,
            runId: "failed",
            status: "stopped",
            endedAt: at(6),
            studio: { ...visual.studio!, batch: linked },
          },
        ],
        questions: [],
      });
      const select = vi.fn();
      await using _desktop = await desktop();
      await using screen = await render(page("done", { select }));
      await expect
        .element(screen.getByRole("button", { name: "Retry this project" }))
        .not.toBeInTheDocument();
      await screen.getByText(/Team · batch team-123/).click();
      const siblings = screen.getByRole("region", { name: "Batch destinations" });
      await siblings.getByRole("button", { name: /API · VPS/ }).click();
      expect(select).toHaveBeenCalledWith("failed");
      await screen.rerender(page("failed", { select }));
      await expect
        .element(screen.getByRole("article", { name: "Review" }))
        .toMatchTextContent("API · VPS");
      await expect
        .element(screen.getByRole("link", { name: "Source workflow · v3" }))
        .toHaveAttribute("href", "/studio?env=laptop&project=app&workflow=review");
      await screen.getByRole("button", { name: "Retry this project" }).click();
      expect(state.commands).toEqual([["workflow batch retry", { runId: "failed" }]]);
      await vi.waitFor(() => expect(select).toHaveBeenCalledWith("retry"));
    });

    it.each([
      { kind: "step", result: "Failed" },
      { kind: "agent", result: { passed: false, summary: "Missing release notes" } },
    ] as const)(
      "shows a negative $kind validation result even when the step finished",
      async ({ kind, result }) => {
        const checks = ["Check version", "Check notes"];
        setup(
          { runs: [{ ...visual, status: "stopped", endedAt: at(4) }], questions: [] },
          {
            vis: [
              step({ name: "1 · Check version [1.1]", kind: "step", result: "Passed" }),
              step({ name: "2 · Check notes [1.2]", kind, result }),
            ],
          },
        );
        state.snapshots = {
          vis: {
            request: "Review the release.",
            documents: [
              {
                id: "review",
                name: "Review",
                revision: 3,
                format: 2,
                graph: {
                  nodes: checks.map((name, index) =>
                    node(String(index), "validation", name, {
                      position: { x: 0, y: index * 180 },
                    }),
                  ),
                  links: [{ from: "0", to: "1", port: "next" }],
                },
              },
            ],
          },
        };
        await using _desktop = await desktop();
        await using screen = await render(view("vis", vi.fn()));
        await expect
          .element(screen.getByRole("group", { name: /^1 · Check version · Completed$/ }))
          .toBeVisible();
        await expect
          .element(screen.getByRole("group", { name: /^2 · Check notes · / }))
          .toMatchTextContent("Failed");
      },
    );

    it("lists both kinds by workflow and what started them, and filters by project", async () => {
      mixed();
      await using _desktop = await desktop();
      await using screen = await render(view(null, vi.fn()));

      const runs = screen.getByRole("navigation", { name: "Workflow runs" });
      const review = runs.getByRole("button", { name: /Review/ });
      await expect.element(review).toMatchTextContent(/Web app · Manual/);
      await expect
        .element(runs.getByRole("button", { name: /Nightly 4/ }))
        .toMatchTextContent(/nightly · Schedule/);

      // A visual workflow is offered by its own name, never as the graph runner they all share.
      await screen.getByRole("combobox", { name: "Workflow" }).click();
      await expect.element(browserPage.getByRole("option", { name: /Review/ })).toBeVisible();
      await expect
        .element(browserPage.getByRole("option", { name: /Loopy Studio/ }))
        .not.toBeInTheDocument();
      await userEvent.keyboard("{Escape}");

      await screen.getByRole("combobox", { name: "Project" }).click();
      await browserPage.getByRole("option", { name: "Web app" }).click();
      await expect.element(runs.getByRole("button", { name: /Nightly 4/ })).not.toBeInTheDocument();
      await expect.element(review).toBeVisible();
    });

    it("draws a visual run's graph beside its steps, and declines its approval with a reason", async () => {
      mixed();
      const open = vi.fn();
      await using _desktop = await desktop();
      await using screen = await render(view("vis", open));

      await expect.element(screen.getByText("Run snapshot")).toBeVisible();
      await expect.element(screen.getByText("Review · v3")).toBeVisible();
      await expect.element(screen.getByText(/Original request/)).toBeVisible();

      await screen.getByRole("button", { name: "Add a reason" }).click();
      await userEvent.fill(
        screen.getByRole("textbox", { name: "Reason for Start the work?" }),
        "Not this sprint",
      );
      await screen.getByRole("button", { name: "Decline", exact: true }).click();
      await vi.waitFor(() =>
        expect(state.commands).toEqual([
          [
            "workflow answer",
            { runId: "vis", name: gate, choice: "Decline", reason: "Not this sprint" },
          ],
        ]),
      );

      await screen.getByRole("button", { name: "Open workflow" }).click();
      expect(open).toHaveBeenCalledWith({
        kind: "visual",
        projectId: project,
        workflowId: "review",
      });
    });

    it("opens a code run's workflow in its file, even when the project picked leaves it out", async () => {
      mixed();
      const open = vi.fn();
      await using _desktop = await desktop();
      await using screen = await render(view("night", open, project));

      // The list keeps to the project, while the run the address names is still the one shown.
      const runs = screen.getByRole("navigation", { name: "Workflow runs" });
      await expect.element(runs.getByRole("button", { name: /Nightly 4/ })).not.toBeInTheDocument();
      await expect.element(screen.getByRole("heading", { name: "Nightly 4" })).toBeVisible();

      await screen.getByRole("button", { name: "Open workflow" }).click();
      expect(open).toHaveBeenCalledWith({ kind: "code", workflow: "nightly", file: "nightly.ts" });
    });
  });
});
