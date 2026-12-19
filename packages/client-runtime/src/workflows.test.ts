import { ProjectId, ThreadId, type StudioSummary } from "@t3tools/contracts";
import type {
  WorkflowQuestion,
  WorkflowRun,
  WorkflowRunReference,
  WorkflowStep,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  listStudioChoices,
  studioThreadRun,
  allWorkflowRunNodes,
  buildWorkflowFeed,
  buildWorkflowTimeline,
  defaultWorkflowListTab,
  defaultWorkflowRunId,
  groupWorkflowRuns,
  listedWorkflowRuns,
  readWorkflowQuestion,
  workflowAgentSummary,
  workflowAnswer,
  workflowChip,
  workflowFlowFocus,
  workflowPausedBeat,
  workflowResultLines,
  workflowRunInvolves,
  workflowRunLists,
  workflowRunNow,
  workflowRunRefreshKey,
  workflowReferenceIssue,
  workflowReferenceLabel,
  workflowReferencePullRequest,
  workflowRunState,
  workflowSaidStart,
  workflowStepReferences,
  workflowStepTime,
  workflowOneLine,
  workflowTriggerLine,
  workflowChoiceTriggerLine,
  workflowDefinitionFileOf,
  workflowRunBucket,
  workflowRunChoices,
  workflowRunIdentity,
  workflowRunMatches,
  workflowRunSource,
  workflowRunSourceLabel,
} from "./workflows.ts";

const two = (value: number) => String(value).padStart(2, "0");
const at = (minute: number, second = 0) => `2026-11-01T00:${two(minute)}:${two(second)}.000Z`;

const run = (runId: string, fields: Partial<WorkflowRun> = {}): WorkflowRun => ({
  runId,
  workflow: "release",
  version: 1,
  title: runId,
  status: "running",
  detail: null,
  result: null,
  pauses: 0,
  retired: false,
  resumesAt: null,
  parentRunId: null,
  parentStep: null,
  startedAt: at(0),
  updatedAt: at(0),
  endedAt: null,
  ...fields,
});
const step = (
  name: string,
  kind: WorkflowStep["kind"],
  from: string,
  to: string | null,
  fields: Partial<WorkflowStep> = {},
): WorkflowStep => ({
  name,
  kind,
  status: to === null ? "running" : "completed",
  attempts: 1,
  detail: null,
  threadId: null,
  environmentId: null,
  result: null,
  said: null,
  startedAt: from,
  endedAt: to,
  ...fields,
});
const question = (runId: string, request: unknown = { title: "Ship?" }): WorkflowQuestion => ({
  runId,
  name: "approve",
  request: request as never,
  askedAt: at(1),
  thread: null,
});

describe("Studio in a conversation", () => {
  it("uses the unfiltered cursor even when the entire first page is archived", async () => {
    const entry = (id: string, archived = false): StudioSummary => ({
      id,
      name: id,
      archived,
      revision: 1,
      updatedAt: 1,
    });
    const archived = Array.from({ length: 100 }, (_, i) => entry("archived-" + i, true));
    const choices = await listStudioChoices(async (after) => {
      if (after === undefined) return archived;
      expect(after).toBe("archived-99");
      return [entry("review"), entry("plan")];
    });
    expect(choices?.map((item) => item.id)).toEqual(["plan", "review"]);
    expect(
      await listStudioChoices(async (after) => (after === undefined ? archived : null)),
    ).toBeNull();
  });

  it("shows the latest matching run and only its own approvals", () => {
    const target = { projectId: ProjectId.make("local"), threadId: ThreadId.make("thread") };
    const studio = { ...target, workflowId: "draft", revision: 1, snapshotId: "request" };
    const latest = run("new", { studio });
    const open = question("new");
    const snapshot = {
      workflows: [],
      runs: [
        run("different-project", { studio: { ...studio, projectId: ProjectId.make("other") } }),
        run("different-chat", { studio: { ...studio, threadId: ThreadId.make("other") } }),
        run("direct"),
        latest,
        run("previous", { studio, endedAt: at(3), status: "completed" }),
      ],
      questions: [question("different-chat"), open, question("direct")],
    };
    expect(studioThreadRun(snapshot, target)).toEqual({
      run: latest,
      questions: [open],
      children: [],
    });
    expect(studioThreadRun(null, target)).toBeUndefined();
  });
});

describe("runs of visual and code workflows together", () => {
  const project = ProjectId.make("app");
  const visual = (
    runId: string,
    workflowId: string,
    fields: Partial<WorkflowRun> = {},
    threadId?: string,
  ): WorkflowRun =>
    run(runId, {
      workflow: "Loopy Studio",
      studio: {
        projectId: project,
        workflowId,
        revision: 1,
        snapshotId: threadId === undefined ? `snap-${runId}` : `chat_${runId}`,
        ...(threadId === undefined ? {} : { threadId: ThreadId.make(threadId) }),
      },
      ...fields,
    });
  it.each([
    ["issues", "issue"],
    ["pullRequests", "pullRequest"],
    ["schedule", "schedule"],
    ["webhook", "webhook"],
  ] as const)("identifies a visual run started by %s", (type, source) => {
    const run = visual("auto_1", "review");
    if (!run.studio) throw new Error("Expected a visual run");
    expect(
      workflowRunSource({ ...run, studio: { ...run.studio, trigger: { type, detail: "event" } } }),
    ).toBe(source);
  });

  const node = (of: WorkflowRun, questions: WorkflowQuestion[] = [], children: never[] = []) => ({
    run: of,
    questions,
    children,
  });

  it("names a visual run by the saved workflow it ran, not the graph runner", () => {
    expect(workflowRunIdentity(visual("v1", "review", { title: "Review" }))).toEqual({
      key: "studio:app/review",
      name: "Review",
      projectId: project,
      workflowId: "review",
    });
    expect(workflowRunIdentity(run("c1"))).toEqual({
      key: "release",
      name: "release",
      projectId: null,
      workflowId: null,
    });
  });

  it("puts each run under one status, a parent where the run it waits on stands", () => {
    const paused = run("child", { status: "paused", parentRunId: "parent" });
    const waiting = run("parent", { status: "waiting" });
    expect(workflowRunBucket(node(run("r")))).toBe("running");
    expect(workflowRunBucket(node(run("q"), [question("q")]))).toBe("needs-approval");
    expect(workflowRunBucket(node(run("p", { status: "paused" })))).toBe("failed");
    expect(
      workflowRunBucket({ run: waiting, questions: [], children: [node(paused)] as never[] }),
    ).toBe("failed");
    const ended = (status: WorkflowRun["status"]) =>
      workflowRunBucket(node(run(status, { status, endedAt: at(2) })));
    expect(ended("completed")).toBe("completed");
    expect(ended("skipped")).toBe("completed");
    // Code stops on purpose, as when a person turns it down.
    expect(ended("stopped")).toBe("completed");
    // A graph stops only when something went wrong; its Stop step completes the run instead.
    expect(
      workflowRunBucket(node(visual("v", "review", { status: "stopped", endedAt: at(2) }))),
    ).toBe("failed");
    expect(ended("cancelled")).toBe("cancelled");
  });

  it("says what started a run when it is known", () => {
    expect(workflowRunSource(visual("v", "review", {}, "thread-1"))).toBe("chat");
    expect(workflowRunSource(visual("v", "review"))).toBe("manual");
    expect(workflowRunSource(visual("v", "review", { source: "schedule" }))).toBe("schedule");
    expect(workflowRunSource(run("s", { source: "schedule" }))).toBe("schedule");
    expect(workflowRunSource(run("i", { source: "issue", parentRunId: "p" }))).toBe("invoked");
    expect(workflowRunSource(run("h"))).toBeNull();
    expect(workflowRunSourceLabel("pullRequest")).toBe("New pull request");
  });

  it("offers every workflow by name, and narrows the list by status, project and workflow", () => {
    const runs = [
      visual("v2", "review", { title: "Review v2", status: "completed", endedAt: at(3) }),
      visual("v1", "review", { title: "Review" }),
      visual("o1", "plan", {
        title: "Plan",
        studio: {
          projectId: ProjectId.make("other"),
          workflowId: "plan",
          revision: 2,
          snapshotId: "x",
        },
      }),
      run("c1"),
    ];
    const groups = groupWorkflowRuns(
      [
        { name: "release", version: 1, triggers: ["webhook tags"] },
        { name: "nightly", version: 1, triggers: [] },
      ],
      runs,
      [],
    );
    const choices = workflowRunChoices(groups, runs);
    // The graph runner is no workflow of its own, and a visual one is named as it last ran.
    expect(choices.map((choice) => choice.name)).toEqual([
      "nightly",
      "Plan",
      "release",
      "Review v2",
    ]);
    expect(choices.map((choice) => workflowChoiceTriggerLine(choice))).toEqual([
      "Started by hand",
      null,
      "Starts on webhook tags",
      null,
    ]);
    const nodes = runs.map((each) => node(each));
    const shown = (
      filters: Parameters<typeof workflowRunMatches>[1],
      status?: ReturnType<typeof workflowRunBucket>,
    ) =>
      nodes
        .filter(
          (each) =>
            workflowRunMatches(each, filters) &&
            (status === undefined || workflowRunBucket(each) === status),
        )
        .map((each) => each.run.runId);
    expect(shown({ projectId: null, workflow: null })).toEqual(["v2", "v1", "o1", "c1"]);
    expect(shown({ projectId: "app", workflow: null }, "running")).toEqual(["v1"]);
    expect(shown({ projectId: null, workflow: "studio:app/review" })).toEqual(["v2", "v1"]);
    expect(shown({ projectId: null, workflow: "release" }, "completed")).toEqual([]);
  });

  it("finds the file a code workflow is defined in, at its version or any other", () => {
    const files = [
      { name: "a.ts", workflows: ["release@2", "nightly@1"] },
      { name: "b.ts", workflows: ["release-notes@1", "release@1"] },
    ];
    expect(workflowDefinitionFileOf(files, run("r", { version: 1 }))).toBe("b.ts");
    expect(workflowDefinitionFileOf(files, run("r", { version: 3 }))).toBe("a.ts");
    expect(workflowDefinitionFileOf(files, run("r", { workflow: "gone" }))).toBeNull();
  });
});

describe("groupWorkflowRuns", () => {
  const registered = [
    { name: "release", version: 1, triggers: ["webhook tags"] },
    { name: "check", version: 1, triggers: [] },
    { name: "report", version: 2, triggers: ["daily at 09:00"] },
  ];

  it("puts what waits on a person first, then each workflow with its own runs", () => {
    const groups = groupWorkflowRuns(
      registered,
      [
        run("done", { status: "completed", endedAt: at(9) }),
        run("busy"),
        run("parent", { status: "waiting", detail: "check" }),
        // The child is what is paused, so its parent is the entry that needs someone.
        run("child", {
          workflow: "check",
          status: "paused",
          parentRunId: "parent",
          parentStep: "check",
        }),
        run("asks", { workflow: "old", status: "waiting", detail: "approve" }),
        run("orphan", { workflow: "old", status: "completed", endedAt: at(8), parentRunId: "x" }),
      ],
      [question("asks")],
    );
    expect(groups.needsYou.map((node) => node.run.runId)).toEqual(["parent", "asks"]);
    expect(groups.needsYou[0]?.children.map((node) => node.run.runId)).toEqual(["child"]);
    expect(
      groups.workflows.map((section) => [
        section.name,
        workflowTriggerLine(section),
        [...section.active, ...section.finished].map((node) => node.run.runId),
      ]),
    ).toEqual([
      // What is under way comes first, then what has run, then what only exists.
      ["release", "Starts on webhook tags", ["busy", "done"]],
      ["old", "No longer registered on this server", ["orphan"]],
      ["check", "Runs as part of other workflows", []],
      ["report", "Starts on daily at 09:00", []],
    ]);
    expect(allWorkflowRunNodes(groups).map((node) => node.run.runId)).toEqual([
      "parent",
      "child",
      "asks",
      "busy",
      "done",
      "orphan",
    ]);
    // Opening the page lands on the first thing to act on, not on its untroubled parent.
    expect(defaultWorkflowRunId(groups)).toBe("child");
  });

  it("opens a run that is under way when nothing waits on anyone, else the newest", () => {
    const quiet = groupWorkflowRuns(
      registered,
      [run("old", { endedAt: at(2), updatedAt: at(2) }), run("live", { workflow: "report" })],
      [],
    );
    expect(defaultWorkflowRunId(quiet)).toBe("live");
    const over = groupWorkflowRuns(
      registered,
      [
        run("first", { endedAt: at(2), updatedAt: at(2) }),
        run("last", { workflow: "report", endedAt: at(5), updatedAt: at(5) }),
      ],
      [],
    );
    expect(defaultWorkflowRunId(over)).toBe("last");
    expect(defaultWorkflowRunId(groupWorkflowRuns(registered, [], []))).toBeNull();
  });
});

describe("the list of runs", () => {
  const only = (fields: Partial<WorkflowRun>, questions: ReadonlyArray<WorkflowQuestion> = []) =>
    allWorkflowRunNodes(groupWorkflowRuns([], [run("a", fields)], questions))[0]!;

  it("gives a run the word the thread list would, and says what it is at", () => {
    const told = (fields: Partial<WorkflowRun>, questions?: ReadonlyArray<WorkflowQuestion>) => {
      const node = only(fields, questions);
      return `${workflowRunState(node).word}: ${workflowRunNow(node)}`;
    };
    expect(told({ status: "waiting", detail: "agent review" })).toBe("Working: review is working");
    expect(told({ status: "waiting", detail: "sleep night" })).toBe("Sleeping: Sleeping at night");
    expect(told({ status: "waiting", detail: "ci" })).toBe("Waiting: Waiting for ci");
    expect(told({ status: "waiting", detail: "approve" }, [question("a")])).toBe(
      "Needs you: Asks: Ship?",
    );
    expect(told({ status: "paused", detail: "build: exit 1\n  at build.ts" })).toBe(
      "Paused: build: exit 1",
    );
    expect(told({ status: "completed", endedAt: at(1), result: { merged: "ba6ac73" } })).toBe(
      "Done: merged: ba6ac73",
    );
    expect(told({ status: "cancelled", endedAt: at(1), detail: "superseded" })).toBe(
      "Cancelled: superseded",
    );
  });

  it("says of a run that waits on one it invoked what that one waits on", () => {
    const groups = groupWorkflowRuns(
      [],
      [
        run("child", { parentRunId: "parent", status: "waiting", title: "Check web" }),
        run("parent", { status: "waiting", detail: "check" }),
      ],
      [question("child")],
    );
    const parent = allWorkflowRunNodes(groups)[0]!;
    expect(workflowRunState(parent).word).toBe("Needs you");
    expect(workflowRunNow(parent)).toBe("Check web: Asks: Ship?");
  });

  it("sorts runs into what waits on a person, what is under way, and everything", () => {
    const groups = groupWorkflowRuns(
      [],
      [
        run("old", { status: "completed", endedAt: at(1), updatedAt: at(1) }),
        run("busy", { updatedAt: at(2) }),
        run("stuck", { status: "paused", updatedAt: at(3) }),
        run("new", { status: "completed", endedAt: at(4), updatedAt: at(4) }),
      ],
      [],
    );
    const lists = workflowRunLists(groups);
    const ids = (nodes: ReadonlyArray<{ readonly run: WorkflowRun }>) =>
      nodes.map((node) => node.run.runId);
    expect(ids(lists["needs-you"])).toEqual(["stuck"]);
    expect(ids(lists.running)).toEqual(["busy"]);
    expect(ids(lists.all)).toEqual(["stuck", "busy", "new", "old"]);
    expect(defaultWorkflowListTab(groups)).toBe("needs-you");
    expect(defaultWorkflowListTab(groupWorkflowRuns([], [run("busy")], []))).toBe("running");
    expect(
      defaultWorkflowListTab(
        groupWorkflowRuns([], [run("old", { status: "completed", endedAt: at(1) })], []),
      ),
    ).toBe("all");
    const invoked = workflowRunLists(
      groupWorkflowRuns(
        [],
        [run("parent"), run("child", { workflow: "check", parentRunId: "parent" }), run("other")],
        [],
      ),
    ).all;
    expect(ids(invoked.filter((node) => workflowRunInvolves(node, "check")))).toEqual(["parent"]);
  });

  it("leaves out what a workflow skipped, but not a skipped step of another run", () => {
    const runs = [
      run("ignored", { status: "skipped", endedAt: at(1) }),
      run("parent"),
      run("child", { status: "skipped", endedAt: at(1), parentRunId: "parent" }),
    ];
    expect(listedWorkflowRuns(runs, false)).toEqual({ runs: [runs[1], runs[2]], skipped: 1 });
    expect(listedWorkflowRuns(runs, true)).toEqual({ runs, skipped: 1 });
  });

  it("marks a workflow with the same letters and colour every time", () => {
    expect(workflowChip("nightly-report").letters).toBe("NR");
    expect(workflowChip("issue").letters).toBe("IS");
    expect(workflowChip("issue")).toEqual(workflowChip("issue"));
  });
});

describe("workflowRunRefreshKey", () => {
  it("reads an ended run again only when it changes, and one under way on any change", () => {
    const snapshot = (runs: ReadonlyArray<WorkflowRun>) => ({ workflows: [], runs, questions: [] });
    const ended = run("old", { endedAt: at(5), updatedAt: at(5) });
    const before = snapshot([ended, run("busy", { updatedAt: at(6) })]);
    const after = snapshot([ended, run("busy", { updatedAt: at(7) })]);
    expect(workflowRunRefreshKey(before, "old")).toBe(workflowRunRefreshKey(after, "old"));
    expect(workflowRunRefreshKey(before, "busy")).not.toBe(workflowRunRefreshKey(after, "busy"));
  });
});

describe("workflowAgentSummary", () => {
  it("tells an agent's words apart from the facts of its result", () => {
    expect(workflowAgentSummary({ result: "Fixed in one line.", said: null })).toEqual({
      said: "Fixed in one line.",
      facts: [],
    });
    expect(
      workflowAgentSummary({
        said: "Reproduced on main.",
        result: { kind: "bug", reproduced: true, surfaces: ["web", "desktop"], prUrl: null },
      }),
    ).toEqual({
      said: "Reproduced on main.",
      facts: [
        { label: "kind", value: "bug" },
        { label: "reproduced", value: "yes" },
        { label: "surfaces", value: "web, desktop" },
      ],
    });
  });

  it("uses an explicit validation summary even when it is too short for a paragraph", () => {
    for (const summary of [
      "All checks passed.",
      "The release note mentions saved searches and offline use.",
    ]) {
      expect(workflowAgentSummary({ said: null, result: { passed: true, summary } })).toEqual({
        said: summary,
        facts: [{ label: "passed", value: "yes" }],
      });
    }
  });

  it("lets the longest prose of a result speak when no closing words were kept", () => {
    const summary =
      "The draft is stored per thread id, and a reload before the thread exists drops it for good.";
    expect(workflowAgentSummary({ said: null, result: { verdict: "merge", summary } })).toEqual({
      said: summary,
      facts: [{ label: "verdict", value: "merge" }],
    });
  });
});

describe("workflowSaidStart", () => {
  it("cuts a long reply where a paragraph ends", () => {
    const said =
      "It is a real bug.\n\n**Where:** line 5.\n\n**Reproduced:** yes, with 3660 seconds.";
    expect(workflowSaidStart(said, 200)).toBeNull();
    expect(workflowSaidStart(said, 40)).toBe("It is a real bug.\n\n**Where:** line 5.");
    expect(workflowSaidStart(said, 10)).toBe("It is a real bug.");
    const unspaced = "这个问题出现在解析器中。".repeat(60);
    expect(workflowSaidStart(unspaced, 10)).toBe("这个问题出现在解析器…");
    expect(workflowSaidStart("😀".repeat(30), 9)).toBe(`${"😀".repeat(4)}…`);
  });
});

describe("buildWorkflowTimeline", () => {
  it("keeps the beats of a run and folds the bookkeeping between them", () => {
    const parent = run("r", { startedAt: at(0), endedAt: at(10) });
    const child = run("c", { parentRunId: "r", parentStep: "check", title: "Check web" });
    const timeline = buildWorkflowTimeline({
      run: parent,
      children: [child],
      nowMs: Date.parse(at(10)),
      steps: [
        step("load", "step", at(0), at(0)),
        step("switch", "step", at(0), at(0)),
        step("triage", "agent", at(0), at(3), { threadId: "t1" }),
        // Two reviews at once.
        step("review-a", "agent", at(3), at(5)),
        step("review-b", "agent", at(3), at(6)),
        step("record", "step", at(6), at(6)),
        step("check/start", "step", at(6), at(6)),
        step("check", "wait", at(6), at(8)),
        step("build", "step", at(8), at(9)),
        step("publish", "step", at(9), at(9), { status: "failed", detail: "503" }),
      ],
    });
    expect(
      timeline.rows.map((row) =>
        row.kind === "quick"
          ? `quick:${row.steps.map((quick) => quick.name).join(",")}`
          : `${row.kind}:${row.name}${row.parallel ? ":parallel" : ""}`,
      ),
    ).toEqual([
      "quick:load,switch",
      "agent:triage",
      "agent:review-a:parallel",
      "agent:review-b:parallel",
      "quick:record",
      // The step that started the invoked run is told by the wait for it.
      "run:check",
      // A plain step that took a minute is a beat; so is one that failed in no time.
      "step:build",
      "step:publish",
    ]);
    const invoked = timeline.rows.find((row) => row.kind === "run");
    expect(invoked?.kind === "run" ? invoked.childRun?.title : null).toBe("Check web");
    // Read as a feed, the two reviews are one row, and the path has a stop per row that matters.
    const feed = buildWorkflowFeed(timeline);
    expect(
      feed.map((row) =>
        row.kind === "together"
          ? row.beats.map((beat) => beat.name).join("+")
          : row.kind === "quick"
            ? "quick"
            : row.name,
      ),
    ).toEqual(["quick", "triage", "review-a+review-b", "quick", "check", "build", "publish"]);
    // The flow opens where the run needs someone, then where it failed, then on how it ended.
    const focus = (status: WorkflowRun["status"], questions: ReadonlyArray<string> = []) =>
      workflowFlowFocus({ rows: feed, status, ended: status === "completed", questions });
    expect(focus("waiting", ["approve"])).toBe("question:approve");
    expect(focus("paused")).toBe("step:publish");
    expect(focus("completed")).toBe("end");
    expect(focus("running")).toBe("step:publish");
    expect(workflowPausedBeat(feed, "paused")?.name).toBe("publish");
    // A failure the workflow caught, with the run going on after it, is not where it paused.
    const caught = buildWorkflowFeed(
      buildWorkflowTimeline({
        run: run("r", { startedAt: at(0) }),
        children: [],
        nowMs: Date.parse(at(10)),
        steps: [
          step("lint", "agent", at(0), at(2), { status: "failed", detail: "timed out" }),
          step("build", "agent", at(2), at(4)),
        ],
      }),
    );
    expect(workflowPausedBeat(caught, "paused")).toBeNull();
    expect(workflowFlowFocus({ rows: caught, status: "paused", ended: false, questions: [] })).toBe(
      "pause",
    );
  });

  it("shows Studio titles without changing how repeated questions and nested steps are addressed", () => {
    const studio = {
      projectId: ProjectId.make("project"),
      workflowId: "review",
      revision: 1,
      snapshotId: "input",
    };
    const steps = [
      step("1 · Record [1.2/2.3]", "step", at(0), at(0)),
      step("2 · Review [1.2/2.4]", "ask", at(1), at(2)),
      step("3 · Review [1.2/2.4]", "ask", at(3), null),
    ];
    const timeline = (record: WorkflowRun) =>
      buildWorkflowTimeline({ run: record, nowMs: Date.parse(at(4)), children: [], steps });
    expect(timeline(run("studio", { studio })).rows).toMatchObject([
      { kind: "quick", steps: [{ name: steps[0]!.name, displayName: "1 · Record" }] },
      { kind: "ask", name: steps[1]!.name, displayName: "2 · Review" },
      { kind: "ask", name: steps[2]!.name, displayName: "3 · Review" },
    ]);
    expect(timeline(run("ordinary")).rows[1]).not.toHaveProperty("displayName");
  });

  it("measures a step that is under way up to now", () => {
    const timeline = buildWorkflowTimeline({
      run: run("r", { startedAt: at(0) }),
      children: [],
      nowMs: Date.parse(at(4)),
      steps: [step("fix", "agent", at(1), null)],
    });
    const [fix] = timeline.rows;
    expect(fix?.kind === "agent" ? [fix.endMs - fix.startMs, timeline.endMs] : null).toEqual([
      180_000,
      Date.parse(at(4)),
    ]);
    // Six started at once and a clock a minute behind: still one row, and no time runs backwards.
    const wide = buildWorkflowTimeline({
      run: run("r", { startedAt: at(1) }),
      children: [],
      nowMs: Date.parse(at(0)),
      steps: [
        step("a", "sleep", at(1), at(2)),
        ...["b", "c", "d", "e", "f"].map((name) => step(name, "sleep", at(1), null)),
      ],
    });
    expect(
      buildWorkflowFeed(wide).map((row) => (row.kind === "together" ? row.beats.length : 1)),
    ).toEqual([6]);
    expect(wide.rows.every((row) => row.endMs >= row.startMs)).toBe(true);
  });
});

describe("workflowResultLines", () => {
  it("reads a result as a sentence or as its fields", () => {
    expect(workflowResultLines("merged as ba6ac7")).toEqual([
      { label: null, value: "merged as ba6ac7" },
    ]);
    expect(workflowResultLines({ sent: true, to: "everyone" })).toEqual([
      { label: "sent", value: "true" },
      { label: "to", value: "everyone" },
    ]);
    expect(workflowResultLines(null)).toEqual([]);
  });
});

describe("readWorkflowQuestion", () => {
  it("reads the title, the choices and the body, and drops parts of another shape", () => {
    expect(
      readWorkflowQuestion(
        question("r", { title: "Ship it?", choices: ["yes", 2], data: { body: "Diff is small." } }),
      ),
    ).toEqual({ title: "Ship it?", choices: ["yes"], body: "Diff is small." });
    expect(readWorkflowQuestion(question("r", null))).toEqual({
      title: "approve",
      choices: [],
      body: null,
    });
  });
});

describe("workflowAnswer", () => {
  it("reads a person's answer off a question's result", () => {
    expect(workflowAnswer({ choice: "Ship", reason: " " })).toEqual({
      choice: "Ship",
      reason: null,
    });
    expect(workflowAnswer({ choice: "Hold", reason: "Too risky" })).toEqual({
      choice: "Hold",
      reason: "Too risky",
    });
    expect(workflowAnswer("done")).toBeNull();
    expect(workflowAnswer(null)).toBeNull();
  });
});

describe("workflow references", () => {
  const reference = (fields: Partial<WorkflowRunReference>): WorkflowRunReference => ({
    kind: "issue",
    key: "k",
    address: {},
    title: "",
    url: null,
    state: null,
    steps: [],
    origin: "step",
    ...fields,
  });
  const issue = (key: string) =>
    reference({
      key,
      address: { projectId: "p1", tracker: "github", scope: "me/app", key },
      steps: ["triage"],
    });
  const pullRequest = reference({
    kind: "pullRequest",
    key: "pr",
    address: { projectId: "p1", host: "github.com", repository: "me/app", number: 418 },
    steps: ["fix", "checks"],
  });
  const machine = reference({ kind: "machine", address: { id: 1 }, title: "box-1" });

  it("names each by what its kind calls it, and a kind it does not know by its title", () => {
    expect(
      [issue("412"), issue("ENG-12"), pullRequest, machine].map(workflowReferenceLabel),
    ).toEqual(["#412", "ENG-12", "#418", "box-1"]);
    expect(workflowReferenceLabel(reference({ kind: "machine" }))).toBe("machine");
  });

  it("opens an issue or pull request only when its address reads as one", () => {
    expect(workflowReferencePullRequest(pullRequest)?.number).toBe(418);
    expect(workflowReferenceIssue(pullRequest)).toBeNull();
    expect(workflowReferenceIssue(reference({ address: { key: 1 } }))).toBeNull();
    expect(workflowReferenceIssue(machine)).toBeNull();
  });

  it("gives a step the things it touched", () => {
    const all = [issue("412"), pullRequest, machine];
    expect(workflowStepReferences(all, "checks")).toEqual([pullRequest]);
    expect(workflowStepReferences(all, "merge")).toEqual([]);
  });
});

describe("workflowStepTime", () => {
  it("keeps one shape down the column", () => {
    expect(workflowStepTime(9)).toBe("0.1s");
    expect(workflowStepTime(342)).toBe("0.3s");
    expect(workflowStepTime(9_700)).toBe("9.7s");
    expect(workflowStepTime(4_000)).toBe("4s");
    expect(workflowStepTime(12_400)).toBe("12s");
  });
});

describe("workflowOneLine", () => {
  it("reads a reply's first sentence as plain words", () => {
    expect(workflowOneLine("## Done\n\nI added `clamp` next to **sum**. Tests pass.")).toBe(
      "I added clamp next to sum.",
    );
    expect(workflowOneLine("- See [the issue](https://x.test/2) first")).toBe(
      "See the issue first",
    );
  });
});
