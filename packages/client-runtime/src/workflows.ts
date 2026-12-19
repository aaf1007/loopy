import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import {
  studioWorkflowName,
  type IssueRef,
  type ProjectId,
  type ThreadId,
  type StudioSummary,
  type PullRequestRef,
  WorkflowIssueAddress,
  WorkflowPullRequestAddress,
  WorkflowReferenceKind,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowDefinitionFile,
  type WorkflowRunReference,
  type WorkflowRunsSnapshot,
  type WorkflowStep,
  type WorkflowSummary,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { studioStepLocation } from "@t3tools/shared/studio";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";

export async function listStudioChoices(
  read: (after: string | undefined) => Promise<readonly StudioSummary[] | null>,
): Promise<readonly StudioSummary[] | null> {
  const choices: StudioSummary[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await read(after);
    if (!page) return null;
    choices.push(...page.filter((item) => !item.archived));
    if (page.length < 100) return choices.sort((a, b) => a.name.localeCompare(b.name));
    after = page.at(-1)!.id;
  }
}

export function studioThreadRun(
  snapshot: WorkflowRunsSnapshot | null,
  target: { projectId: ProjectId; threadId: ThreadId },
): WorkflowRunNode | undefined {
  const run = snapshot?.runs.find(
    (candidate) =>
      candidate.studio?.projectId === target.projectId &&
      candidate.studio.threadId === target.threadId,
  );
  if (!run || !snapshot) return undefined;
  return {
    run,
    children: [],
    questions: snapshot.questions.filter((question) => question.runId === run.runId),
  };
}

export interface WorkflowQuestionView {
  readonly title: string;
  readonly choices: ReadonlyArray<string>;
  readonly body: string | null;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

/**
 * What a question shows. `request` is whatever the workflow handed `ask`, so a part that is
 * missing or of another shape is left out instead of failing the whole list.
 */
export function readWorkflowQuestion(question: WorkflowQuestion): WorkflowQuestionView {
  const title = field(question.request, "title");
  const choices = field(question.request, "choices");
  const body = field(field(question.request, "data"), "body");
  return {
    title: typeof title === "string" && title.trim() !== "" ? title : question.name,
    choices: Array.isArray(choices)
      ? choices.filter((choice): choice is string => typeof choice === "string")
      : [],
    body: typeof body === "string" && body.trim() !== "" ? body : null,
  };
}

/**
 * What a run's detail is read again on, out of the live list: the run's last change once it has
 * ended. Steps do not move a run's `updatedAt`, so one under way is read again on any change.
 */
export function workflowRunRefreshKey(
  snapshot: WorkflowRunsSnapshot | undefined,
  runId: string,
): unknown {
  const run = snapshot?.runs.find((candidate) => candidate.runId === runId);
  return run === undefined || run.endedAt === null ? snapshot : run.updatedAt;
}

export interface WorkflowRunNode {
  readonly run: WorkflowRun;
  /** The runs it invoked, in the order they started. */
  readonly children: ReadonlyArray<WorkflowRunNode>;
  /** Questions open on this run. */
  readonly questions: ReadonlyArray<WorkflowQuestion>;
}

/** One workflow and the runs of it that nobody has to act on. */
export interface WorkflowSection {
  readonly name: string;
  /** What starts it, in words. Null for a workflow this server no longer has registered. */
  readonly triggers: ReadonlyArray<string> | null;
  readonly active: ReadonlyArray<WorkflowRunNode>;
  readonly finished: ReadonlyArray<WorkflowRunNode>;
  /** It has runs, and every one was invoked by a run of another workflow. */
  readonly invokedOnly: boolean;
  /** It has never run here, as far as the list goes back. */
  readonly neverRan: boolean;
}

export interface WorkflowRunGroups {
  /** Runs a person has to act on: one has a question open or is paused, itself or below it. */
  readonly needsYou: ReadonlyArray<WorkflowRunNode>;
  /** Every workflow there is, busiest first, each with its other runs. */
  readonly workflows: ReadonlyArray<WorkflowSection>;
}

const needsPerson = (node: WorkflowRunNode): boolean =>
  node.questions.length > 0 || node.run.status === "paused" || node.children.some(needsPerson);

/**
 * The list a person reads: what waits on them first, then each workflow with its runs. A run
 * that another invoked sits under that one, so a piece of work is one entry, and a workflow that
 * has not run yet is still listed, since the list is also how one learns what exists. `runs` is
 * newest first and that order is kept.
 */
/**
 * The runs a list shows: without those a workflow skipped as not its to do, unless asked for
 * them. A skipped run that another run invoked stays, as a step of that one.
 */
export function listedWorkflowRuns(
  runs: ReadonlyArray<WorkflowRun>,
  showSkipped: boolean,
): { readonly runs: ReadonlyArray<WorkflowRun>; readonly skipped: number } {
  const hidden = (run: WorkflowRun) => run.status === "skipped" && run.parentRunId === null;
  const skipped = runs.filter(hidden).length;
  return { runs: showSkipped ? runs : runs.filter((run) => !hidden(run)), skipped };
}

export function groupWorkflowRuns(
  workflows: ReadonlyArray<WorkflowSummary>,
  runs: ReadonlyArray<WorkflowRun>,
  questions: ReadonlyArray<WorkflowQuestion>,
): WorkflowRunGroups {
  const listed = new Set(runs.map((run) => run.runId));
  const childrenOf = new Map<string, WorkflowRun[]>();
  const roots: WorkflowRun[] = [];
  for (const run of runs) {
    if (run.parentRunId === null || !listed.has(run.parentRunId)) {
      roots.push(run);
      continue;
    }
    const siblings = childrenOf.get(run.parentRunId);
    if (siblings) siblings.push(run);
    else childrenOf.set(run.parentRunId, [run]);
  }
  const node = (run: WorkflowRun): WorkflowRunNode => ({
    run,
    questions: questions.filter((question) => question.runId === run.runId),
    children: (childrenOf.get(run.runId) ?? [])
      .slice()
      .sort((left, right) => left.startedAt.localeCompare(right.startedAt))
      .map(node),
  });
  const needsYou: WorkflowRunNode[] = [];
  const sections = new Map<string, { active: WorkflowRunNode[]; finished: WorkflowRunNode[] }>();
  const sectionOf = (name: string) => {
    const known = sections.get(name);
    if (known) return known;
    const made = { active: [], finished: [] };
    sections.set(name, made);
    return made;
  };
  for (const root of roots.map(node)) {
    if (needsPerson(root)) needsYou.push(root);
    else if (root.run.endedAt === null) sectionOf(root.run.workflow).active.push(root);
    else sectionOf(root.run.workflow).finished.push(root);
  }
  const registered = new Map(workflows.map((workflow) => [workflow.name, workflow] as const));
  const hasRuns = new Set(runs.map((run) => run.workflow));
  const hasRootRuns = new Set(roots.map((run) => run.workflow));
  const names = [...new Set([...sections.keys(), ...registered.keys(), ...hasRuns])];
  const rank = (name: string) => {
    const section = sections.get(name);
    if (section !== undefined && section.active.length > 0) return 0;
    return section !== undefined && section.finished.length > 0 ? 1 : 2;
  };
  return {
    needsYou,
    workflows: names
      .map((name) => ({
        name,
        triggers: registered.get(name)?.triggers ?? null,
        active: sections.get(name)?.active ?? [],
        finished: sections.get(name)?.finished ?? [],
        invokedOnly: hasRuns.has(name) && !hasRootRuns.has(name),
        neverRan: !hasRuns.has(name),
      }))
      .slice()
      .sort(
        (left, right) => rank(left.name) - rank(right.name) || left.name.localeCompare(right.name),
      ),
  };
}

/** Every run of these, parents before the runs they invoked. */
function flattenWorkflowRunNodes(
  nodes: ReadonlyArray<WorkflowRunNode>,
): ReadonlyArray<WorkflowRunNode> {
  return nodes.flatMap((node) => [node, ...flattenWorkflowRunNodes(node.children)]);
}

/** Every run in the list, in the order it is listed. */
export function allWorkflowRunNodes(groups: WorkflowRunGroups): ReadonlyArray<WorkflowRunNode> {
  return flattenWorkflowRunNodes([
    ...groups.needsYou,
    ...groups.workflows.flatMap((section) => [...section.active, ...section.finished]),
  ]);
}

/** The run to show when none was picked: the first that waits on a person, else one under way. */
export function defaultWorkflowRunId(groups: WorkflowRunGroups): string | null {
  const waiting = flattenWorkflowRunNodes(groups.needsYou).find(
    (node) => node.questions.length > 0 || node.run.status === "paused",
  );
  const rest = groups.workflows;
  return (
    waiting?.run.runId ??
    rest.find((section) => section.active.length > 0)?.active[0]?.run.runId ??
    rest
      .flatMap((section) => section.finished)
      .slice()
      .sort((left, right) => right.run.updatedAt.localeCompare(left.run.updatedAt))[0]?.run.runId ??
    null
  );
}

/** What starts a workflow, in words. */
export function workflowTriggerLine(
  section: WorkflowSection,
  resolve: MFunctionType = mFallback,
): string {
  if (section.triggers === null) return resolve(msg("No longer registered on this server"));
  if (section.invokedOnly) return resolve(msg("Runs as part of other workflows"));
  return section.triggers.length === 0
    ? resolve(msg("Started by hand"))
    : resolve(msg("Starts on {triggers}", { triggers: section.triggers.join(", ") }));
}

export type WorkflowListTab = "needs-you" | "running" | "all";

/**
 * The three lists a person switches between. Each is whole pieces of work, newest change first: a
 * run that another invoked is reached through that one.
 */
export function workflowRunLists(
  groups: WorkflowRunGroups,
): Readonly<Record<WorkflowListTab, ReadonlyArray<WorkflowRunNode>>> {
  const byChange = (nodes: ReadonlyArray<WorkflowRunNode>) =>
    [...nodes].sort((left, right) => right.run.updatedAt.localeCompare(left.run.updatedAt));
  const running = groups.workflows.flatMap((section) => section.active);
  const finished = groups.workflows.flatMap((section) => section.finished);
  return {
    "needs-you": byChange(groups.needsYou),
    running: byChange(running),
    all: [...byChange(groups.needsYou), ...byChange(running), ...byChange(finished)],
  };
}

/** Whether a run is of this workflow or invoked one, so a workflow that only runs inside others is found. */
export function workflowRunInvolves(node: WorkflowRunNode, workflow: string): boolean {
  return (
    node.run.workflow === workflow ||
    node.children.some((child) => workflowRunInvolves(child, workflow))
  );
}

/** The list to open on: what waits on a person, else what is under way, else everything. */
export function defaultWorkflowListTab(groups: WorkflowRunGroups): WorkflowListTab {
  if (groups.needsYou.length > 0) return "needs-you";
  return groups.workflows.some((section) => section.active.length > 0) ? "running" : "all";
}

/**
 * Which workflow a run is of, the same for every run of it. Every visual run is a run of the one
 * graph runner, so its identity is the project and saved workflow it ran, named as it was then.
 */
export interface WorkflowRunIdentity {
  readonly key: string;
  readonly name: string;
  /** The project a visual workflow is saved in; null for one defined in code. */
  readonly projectId: ProjectId | null;
  /** The saved visual workflow; null for one defined in code. */
  readonly workflowId: string | null;
}

export function workflowRunIdentity(
  run: Pick<WorkflowRun, "workflow" | "title" | "studio">,
): WorkflowRunIdentity {
  if (run.studio === undefined) {
    return { key: run.workflow, name: run.workflow, projectId: null, workflowId: null };
  }
  const { projectId, workflowId } = run.studio;
  return { key: `studio:${projectId}/${workflowId}`, name: run.title, projectId, workflowId };
}

/** Whether a run is of this workflow or invoked one, by identity key. */
function workflowRunIsOf(node: WorkflowRunNode, key: string): boolean {
  return (
    workflowRunIdentity(node.run).key === key ||
    node.children.some((child) => workflowRunIsOf(child, key))
  );
}

export type WorkflowRunBucket = "needs-approval" | "failed" | "running" | "completed" | "cancelled";
export type WorkflowRunFilter = "all" | WorkflowRunBucket;

const asksPerson = (node: WorkflowRunNode): boolean =>
  node.questions.length > 0 || node.children.some(asksPerson);
const pausedBelow = (node: WorkflowRunNode): boolean =>
  node.run.status === "paused" || node.children.some(pausedBelow);

/**
 * Where a piece of work stands, one filter each. A run waiting on one it invoked stands where that
 * one does. A visual run that stopped failed: a graph stops on a failed check, a used-up step limit
 * or an approval it could not ask for, while its Stop step completes the run. Code stops on purpose,
 * as when a person turns it down, so that completes, and so does a skip: nobody cancelled either.
 */
export function workflowRunBucket(node: WorkflowRunNode): WorkflowRunBucket {
  switch (node.run.status) {
    case "completed":
    case "skipped":
      return "completed";
    case "stopped":
      return node.run.studio === undefined ? "completed" : "failed";
    case "cancelled":
      return "cancelled";
    default:
      return asksPerson(node) ? "needs-approval" : pausedBelow(node) ? "failed" : "running";
  }
}

export type WorkflowRunSourceKind =
  | "chat"
  | "manual"
  | "invoked"
  | NonNullable<WorkflowRun["source"]>;

/** What started a run, when that is known. */
export function workflowRunSource(
  run: Pick<WorkflowRun, "studio" | "source" | "parentRunId">,
): WorkflowRunSourceKind | null {
  if (run.parentRunId !== null) return "invoked";
  if (run.source !== undefined) return run.source;
  if (run.studio !== undefined) {
    const trigger = run.studio.trigger?.type;
    if (trigger === "issues") return "issue";
    if (trigger === "pullRequests") return "pullRequest";
    if (trigger !== undefined) return trigger;
    return run.studio.threadId !== undefined || run.studio.snapshotId.startsWith("chat_")
      ? "chat"
      : "manual";
  }
  return null;
}

export function workflowRunSourceLabel(
  source: WorkflowRunSourceKind,
  resolve: MFunctionType = mFallback,
): string {
  switch (source) {
    case "chat":
      return resolve(msg("Chat", { $context: "what started a workflow run" }));
    case "manual":
      return resolve(msg("Manual", { $context: "what started a workflow run" }));
    case "invoked":
      return resolve(msg("Another workflow", { $context: "what started a workflow run" }));
    case "schedule":
      return resolve(msg("Schedule", { $context: "what started a workflow run" }));
    case "webhook":
      return resolve(msg("Webhook", { $context: "what started a workflow run" }));
    case "issue":
      return resolve(msg("New issue", { $context: "what started a workflow run" }));
    case "pullRequest":
      return resolve(msg("New pull request", { $context: "what started a workflow run" }));
  }
}

/** A workflow to filter runs by. */
export interface WorkflowRunChoice extends WorkflowRunIdentity {
  /** What starts one defined in code, in words; null for a visual one or one gone from the server. */
  readonly triggers: ReadonlyArray<string> | null;
  readonly invokedOnly: boolean;
  readonly neverRan: boolean;
}

/**
 * Every workflow a list can be narrowed to, by name: each defined in code, run or not, and each
 * visual one that has run, named as its latest run had it.
 */
export function workflowRunChoices(
  groups: WorkflowRunGroups,
  runs: ReadonlyArray<WorkflowRun>,
): ReadonlyArray<WorkflowRunChoice> {
  const visual = new Map<string, WorkflowRunChoice>();
  for (const run of runs) {
    if (run.studio === undefined) continue;
    const identity = workflowRunIdentity(run);
    if (visual.has(identity.key)) continue;
    visual.set(identity.key, { ...identity, triggers: null, invokedOnly: false, neverRan: false });
  }
  const code = groups.workflows
    .filter((section) => section.name !== studioWorkflowName)
    .map((section): WorkflowRunChoice => ({
      key: section.name,
      name: section.name,
      projectId: null,
      workflowId: null,
      triggers: section.triggers,
      invokedOnly: section.invokedOnly,
      neverRan: section.neverRan,
    }));
  return [...code, ...visual.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** What starts a workflow defined in code, in words; null for a visual one. */
export function workflowChoiceTriggerLine(
  choice: WorkflowRunChoice,
  resolve: MFunctionType = mFallback,
): string | null {
  if (choice.workflowId !== null) return null;
  return workflowTriggerLine(
    {
      name: choice.name,
      triggers: choice.triggers,
      active: [],
      finished: [],
      invokedOnly: choice.invokedOnly,
      neverRan: choice.neverRan,
    },
    resolve,
  );
}

export interface WorkflowRunFilters {
  /** Only visual runs saved in this project; null for every run. */
  readonly projectId: string | null;
  /** A `WorkflowRunIdentity` key; null for every workflow. */
  readonly workflow: string | null;
}

/** Whether a listed piece of work is of the project and workflow picked. */
export function workflowRunMatches(node: WorkflowRunNode, filters: WorkflowRunFilters): boolean {
  return (
    (filters.projectId === null || workflowRunIdentity(node.run).projectId === filters.projectId) &&
    (filters.workflow === null || workflowRunIsOf(node, filters.workflow))
  );
}

/**
 * The definition file a run's workflow is in: the one with its version, else one with any version
 * of it. Null when no file defines it any more.
 */
export function workflowDefinitionFileOf(
  files: ReadonlyArray<Pick<WorkflowDefinitionFile, "name" | "workflows">>,
  run: Pick<WorkflowRun, "workflow" | "version">,
): string | null {
  const exact = `${run.workflow}@${run.version}`;
  return (
    files.find((file) => file.workflows.includes(exact))?.name ??
    files.find((file) => file.workflows.some((entry) => entry.startsWith(`${run.workflow}@`)))
      ?.name ??
    null
  );
}

const CHIP_TONES = 5;

/** A workflow's mark in the list: two letters and one of a few colours, the same every time. */
export function workflowChip(name: string): { readonly letters: string; readonly tone: number } {
  const parts = name.split(/[^\p{L}\p{N}]+/u).filter((part) => part !== "");
  const letters =
    parts.length > 1 ? `${parts[0]![0]}${parts[1]![0]}` : (parts[0] ?? name).slice(0, 2);
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) % 9973;
  return { letters: letters.toUpperCase(), tone: hash % CHIP_TONES };
}

export type WorkflowRunTone = "input" | "failed" | "working" | "quiet" | "done";

/** A run's state as the one word the thread list would use for it. */
export function workflowRunState(
  node: WorkflowRunNode,
  resolve: MFunctionType = mFallback,
): {
  readonly word: string;
  readonly tone: WorkflowRunTone;
} {
  const { run } = node;
  const input = {
    word: resolve(msg("Needs you", { $context: "workflow run status: it waits on a person" })),
    tone: "input",
  } as const;
  const working = {
    word: resolve(msg("Working", { $context: "workflow run status" })),
    tone: "working",
  } as const;
  if (node.questions.length > 0) return input;
  switch (run.status) {
    case "paused":
      return {
        word: resolve(msg("Paused", { $context: "workflow run status" })),
        tone: "failed",
      };
    case "running":
      return working;
    case "waiting": {
      const detail = run.detail ?? "";
      if (detail.startsWith("agent ")) return working;
      if (detail.startsWith("sleep ")) {
        return {
          word: resolve(msg("Sleeping", { $context: "workflow run status" })),
          tone: "quiet",
        };
      }
      // Something below it holds it up; say that, not that it idles.
      if (node.children.some(needsPerson)) return input;
      return { word: resolve(msg("Waiting", { $context: "workflow run status" })), tone: "quiet" };
    }
    case "completed":
      return { word: resolve(msg("Done", { $context: "workflow run status" })), tone: "done" };
    case "stopped":
      return { word: resolve(msg("Stopped", { $context: "workflow run status" })), tone: "quiet" };
    case "skipped":
      return { word: resolve(msg("Skipped", { $context: "workflow run status" })), tone: "quiet" };
    case "cancelled":
      return {
        word: resolve(msg("Cancelled", { $context: "workflow run status" })),
        tone: "quiet",
      };
  }
}

const firstLine = (text: string) => text.trim().split("\n", 1)[0]!.trim();

/** What a run is at right now, as the line under its title. */
export function workflowRunNow(node: WorkflowRunNode, resolve: MFunctionType = mFallback): string {
  const { run } = node;
  const detail = run.detail?.trim() ?? "";
  const asked = node.questions[0];
  if (asked !== undefined) {
    const more = node.questions.length - 1;
    const question = readWorkflowQuestion(asked).title;
    return more > 0
      ? resolve(msg("Asks: {question} and {more} more", { question, more }))
      : resolve(msg("Asks: {question}", { question }));
  }
  const below = flattenWorkflowRunNodes(node.children);
  const holding = below.find(
    (child) => child.questions.length > 0 || child.run.status === "paused",
  );
  switch (run.status) {
    case "paused":
      return detail === "" ? resolve(msg("A step failed")) : firstLine(detail);
    case "running":
      return resolve(msg("Running its own steps"));
    case "waiting":
      if (holding !== undefined) {
        return `${holding.run.title}: ${workflowRunNow(holding, resolve)}`;
      }
      if (detail.startsWith("agent ")) {
        return resolve(msg("{step} is working", { step: detail.slice(6) }));
      }
      if (detail.startsWith("sleep ")) {
        return resolve(msg("Sleeping at {step}", { step: detail.slice(6) }));
      }
      if (below.some((child) => child.run.endedAt === null)) {
        const open = below.filter((child) => child.run.endedAt === null);
        return open.length === 1
          ? resolve(msg("Runs {run}", { run: open[0]!.run.title }))
          : resolve(msg("{count} runs under way", { count: open.length }));
      }
      return detail === ""
        ? resolve(msg("Waiting", { $context: "what a workflow run is doing now" }))
        : resolve(msg("Waiting for {step}", { step: detail }));
    case "completed": {
      const line = workflowResultLines(run.result)[0];
      if (line === undefined) {
        return resolve(msg("Finished", { $context: "what a workflow run is doing now" }));
      }
      return firstLine(line.label === null ? line.value : `${line.label}: ${line.value}`);
    }
    case "stopped":
    case "skipped":
    case "cancelled":
      return detail === "" ? resolve(msg("Ended early")) : firstLine(detail);
  }
}

/** A run's result as lines a person can read: a sentence, or the fields of an object. */
export function workflowResultLines(
  result: WorkflowRun["result"],
): ReadonlyArray<{ readonly label: string | null; readonly value: string }> {
  if (result === null) return [];
  if (typeof result !== "object") return [{ label: null, value: String(result) }];
  if (Array.isArray(result)) return [{ label: null, value: JSON.stringify(result) }];
  return Object.entries(result).map(([label, value]) => ({
    label,
    value: typeof value === "string" ? value : JSON.stringify(value),
  }));
}

// A step this short is bookkeeping between the parts of a run that take time.
const QUICK_STEP_MS = 1_000;

interface StepPresentation {
  readonly displayName?: string;
}

export interface WorkflowBeat extends StepPresentation {
  readonly kind: WorkflowStep["kind"] | "run";
  readonly name: string;
  readonly status: WorkflowStep["status"];
  readonly attempts: number;
  /** A failure's reason, or when a sleep wakes. */
  readonly detail: string | null;
  /** What it produced: a value, an agent's data or reply, the answer to a question. */
  readonly result: WorkflowStep["result"];
  /** What an agent said in closing, when its result is data. */
  readonly said: string | null;
  readonly startMs: number;
  /** When it ended, or `nowMs` while it is under way. */
  readonly endMs: number;
  readonly thread: { readonly threadId: string; readonly environmentId: string | null } | null;
  /** The run this step invoked and waited for. */
  readonly childRun: WorkflowRun | null;
  /** Another beat was under way at the same time. */
  readonly parallel: boolean;
}

export interface WorkflowQuickSteps {
  readonly kind: "quick";
  readonly steps: ReadonlyArray<WorkflowStep & StepPresentation>;
  readonly startMs: number;
  readonly endMs: number;
}

export type WorkflowTimelineRow = WorkflowBeat | WorkflowQuickSteps;

export interface WorkflowTimeline {
  readonly rows: ReadonlyArray<WorkflowTimelineRow>;
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * A run's steps as the story of the run: what took time or involved someone is a beat, and the
 * quick steps between two beats fold into one row, since a journal of them hides where the run
 * is. An invoked run takes the place of the two steps that started and awaited it.
 */
export function buildWorkflowTimeline(input: {
  readonly run: Pick<WorkflowRun, "runId" | "startedAt" | "endedAt" | "studio">;
  readonly steps: ReadonlyArray<WorkflowStep>;
  readonly children: ReadonlyArray<WorkflowRun>;
  readonly nowMs: number;
}): WorkflowTimeline {
  const childByStep = new Map(
    input.children
      .filter((child) => child.parentRunId === input.run.runId && child.parentStep !== null)
      .map((child) => [child.parentStep, child] as const),
  );
  const startMs = Date.parse(input.run.startedAt);
  // A caller's clock can be a minute old. Now is never before anything the run has done.
  const nowMs = Math.max(
    input.nowMs,
    startMs,
    ...input.steps.map((step) => Date.parse(step.endedAt ?? step.startedAt)),
  );
  const endMs = input.run.endedAt === null ? nowMs : Date.parse(input.run.endedAt);
  const rows: WorkflowTimelineRow[] = [];
  const beats: WorkflowBeat[] = [];
  let quick: (WorkflowStep & StepPresentation)[] = [];
  const flush = () => {
    if (quick.length === 0) return;
    rows.push({
      kind: "quick",
      steps: quick,
      startMs: Date.parse(quick[0]!.startedAt),
      endMs: Date.parse(quick.at(-1)!.endedAt ?? quick.at(-1)!.startedAt),
    });
    quick = [];
  };
  for (const step of input.steps) {
    // The step that started an invoked run is told by the wait that follows it.
    if (step.kind === "step" && step.name.endsWith("/start")) {
      if (childByStep.has(step.name.slice(0, -"/start".length))) continue;
    }
    const stepStart = Date.parse(step.startedAt);
    const stepEnd = step.endedAt === null ? nowMs : Date.parse(step.endedAt);
    const childRun = step.kind === "wait" ? (childByStep.get(step.name) ?? null) : null;
    const isBeat =
      step.kind !== "step" ||
      step.status !== "completed" ||
      step.attempts > 1 ||
      stepEnd - stepStart >= QUICK_STEP_MS;
    const displayName = input.run.studio && studioStepLocation(step.name)?.title;
    if (!isBeat) {
      quick.push(displayName ? { ...step, displayName } : step);
      continue;
    }
    flush();
    const beat: WorkflowBeat = {
      kind: childRun === null ? step.kind : "run",
      name: step.name,
      ...(displayName ? { displayName } : {}),
      status: step.status,
      attempts: step.attempts,
      detail: step.detail,
      result: step.result,
      said: step.said,
      startMs: stepStart,
      endMs: Math.max(stepStart, stepEnd),
      thread:
        step.threadId === null
          ? null
          : { threadId: step.threadId, environmentId: step.environmentId },
      childRun,
      parallel: false,
    };
    beats.push(beat);
    rows.push(beat);
  }
  flush();
  const overlaps = (left: WorkflowBeat, right: WorkflowBeat) =>
    left !== right && left.startMs < openEnd(right) && right.startMs < openEnd(left);
  return {
    rows: rows.map((row) =>
      row.kind === "quick"
        ? row
        : { ...row, parallel: beats.some((other) => overlaps(row, other)) },
    ),
    startMs,
    endMs: Math.max(endMs, ...beats.map((beat) => beat.endMs), startMs + 1),
  };
}

/** When a beat stops overlapping what starts after it: one still under way never does. */
const openEnd = (beat: WorkflowBeat) =>
  beat.status === "running" ? Number.POSITIVE_INFINITY : beat.endMs;

/** What a person answered a question with, when a step's result is such an answer. */
export function workflowAnswer(
  result: WorkflowStep["result"],
): { readonly choice: string; readonly reason: string | null } | null {
  const choice = field(result, "choice");
  const reason = field(result, "reason");
  return typeof choice === "string"
    ? { choice, reason: typeof reason === "string" && reason.trim() !== "" ? reason : null }
    : null;
}

/** Steps that were under way at the same time, shown side by side. */
export interface WorkflowTogether {
  readonly kind: "together";
  readonly beats: ReadonlyArray<WorkflowBeat>;
}

export type WorkflowFeedRow = WorkflowTimelineRow | WorkflowTogether;

/**
 * The timeline as it is read: beats that overlapped become one row, so two reviewers at once look
 * like two reviewers at once and not like one after the other.
 */
export function buildWorkflowFeed(timeline: WorkflowTimeline): ReadonlyArray<WorkflowFeedRow> {
  const rows: WorkflowFeedRow[] = [];
  let together: WorkflowBeat[] = [];
  let until = 0;
  const flush = () => {
    if (together.length === 1) rows.push(together[0]!);
    else if (together.length > 1) rows.push({ kind: "together", beats: together });
    together = [];
  };
  for (const row of timeline.rows) {
    if (row.kind === "quick") {
      flush();
      rows.push(row);
      continue;
    }
    if (together.length > 0 && row.parallel && row.startMs < until) {
      together.push(row);
      until = Math.max(until, openEnd(row));
      continue;
    }
    flush();
    together = [row];
    until = openEnd(row);
  }
  flush();
  return rows;
}

/** The steps of a feed that take a place in the run's flow: every beat, in order. */
const beatsOf = (rows: ReadonlyArray<WorkflowFeedRow>) =>
  rows.flatMap((row) => (row.kind === "quick" ? [] : row.kind === "together" ? row.beats : [row]));

/**
 * The step a paused run stopped at: the last that failed, unless the run went on after it, since
 * then the workflow caught that failure. Null when the run is not paused at a step.
 */
export function workflowPausedBeat(
  rows: ReadonlyArray<WorkflowFeedRow>,
  status: WorkflowRun["status"],
): WorkflowBeat | null {
  if (status !== "paused") return null;
  const failed = beatsOf(rows).findLast((beat) => beat.status === "failed");
  if (failed === undefined) return null;
  const wentOn = rows.some((row) =>
    row.kind === "together"
      ? row.beats.some((beat) => beat !== failed && beat.startMs >= failed.endMs)
      : row !== failed && row.startMs >= failed.endMs,
  );
  return wentOn ? null : failed;
}

/**
 * Which part of a run's flow to open on: what waits on a person, then where it failed, then how
 * it ended, then what is under way. Keys are `step:<name>`, `question:<name>`, `pause` and `end`.
 */
export function workflowFlowFocus(input: {
  readonly rows: ReadonlyArray<WorkflowFeedRow>;
  readonly status: WorkflowRun["status"];
  readonly ended: boolean;
  /** The names of the questions that wait on a person. */
  readonly questions: ReadonlyArray<string>;
}): string | null {
  const beats = beatsOf(input.rows);
  const asked = input.questions[0];
  if (asked !== undefined) {
    const at = beats.find(
      (beat) =>
        beat.kind === "ask" && beat.status === "running" && input.questions.includes(beat.name),
    );
    return at === undefined ? `question:${asked}` : `step:${at.name}`;
  }
  if (input.status === "paused") {
    const failed = workflowPausedBeat(input.rows, input.status);
    return failed === null ? "pause" : `step:${failed.name}`;
  }
  if (input.ended) return "end";
  const last = beats.findLast((beat) => beat.status === "running") ?? beats.at(-1);
  return last === undefined ? null : `step:${last.name}`;
}

const FACT_LENGTH = 48;
const FACTS_SHOWN = 6;
// A string this long is the agent talking, not a fact about its work.
const PROSE_LENGTH = 80;

const words = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();

function factValue(value: unknown): string | null {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    const text = value.trim();
    return text !== "" && text.length <= FACT_LENGTH && !text.includes("\n") ? text : null;
  }
  if (Array.isArray(value) && value.length > 0 && value.length <= 4) {
    const parts = value.map(factValue);
    const joined = parts.join(", ");
    return parts.every((part) => part !== null) && joined.length <= FACT_LENGTH ? joined : null;
  }
  return null;
}

/**
 * What an agent step has to say for itself: its words, and the short facts of its result. With no
 * closing words kept, use its summary or the longest piece of prose in the result.
 */
export function workflowAgentSummary(beat: Pick<WorkflowBeat, "result" | "said">): {
  readonly said: string | null;
  readonly facts: ReadonlyArray<{ readonly label: string; readonly value: string }>;
} {
  const { result } = beat;
  const kept = beat.said?.trim() ?? "";
  if (typeof result === "string") {
    return { said: kept !== "" ? kept : result.trim() === "" ? null : result.trim(), facts: [] };
  }
  if (result === null || typeof result !== "object" || Array.isArray(result)) {
    return { said: kept === "" ? null : kept, facts: [] };
  }
  const entries = Object.entries(result);
  const summary =
    kept === "" && "summary" in result && typeof result.summary === "string"
      ? result.summary.trim()
      : "";
  const prose =
    kept !== "" || summary !== ""
      ? null
      : (entries
          .filter(
            (entry): entry is [string, string] =>
              typeof entry[1] === "string" && entry[1].trim().length >= PROSE_LENGTH,
          )
          .slice()
          .sort((left, right) => right[1].length - left[1].length)[0] ?? null);
  return {
    said: kept || summary || prose?.[1].trim() || null,
    facts: entries
      .flatMap(([key, value]) => {
        if (summary && key === "summary") return [];
        const text = factValue(value);
        return text === null ? [] : [{ label: words(key), value: text }];
      })
      .slice(0, FACTS_SHOWN),
  };
}

/**
 * The start of what an agent said, cut where a paragraph ends so no markup is left half open.
 * Null when all of it fits.
 */
export function workflowSaidStart(said: string, limit: number): string | null {
  if (said.length <= limit) return null;
  const paragraphs = said.split(/\n{2,}/);
  let kept = paragraphs[0]!;
  for (const paragraph of paragraphs.slice(1)) {
    if (kept.length + paragraph.length + 2 > limit) break;
    kept = `${kept}\n\n${paragraph}`;
  }
  // One paragraph that runs on is cut at a word, which can still split markup but not a word.
  // Text with no space before the limit, such as Chinese, is cut at the limit, never inside a
  // surrogate pair.
  if (kept.length > limit * 2) {
    const space = kept.lastIndexOf(" ", limit);
    const before = kept.charCodeAt(limit - 1);
    const highSurrogateLast = before >= 0xd800 && before <= 0xdbff;
    const end = space > 0 ? space : highSurrogateLast ? limit - 1 : limit;
    kept = `${kept.slice(0, end)}…`;
  }
  return kept === said ? null : kept;
}

const decodeIssueAddress = Schema.decodeUnknownOption(WorkflowIssueAddress);
const decodePullRequestAddress = Schema.decodeUnknownOption(WorkflowPullRequestAddress);

/** A reference's issue, when it is one and its address reads as one. */
export function workflowReferenceIssue(reference: WorkflowRunReference): IssueRef | null {
  return reference.kind === WorkflowReferenceKind.issue
    ? Option.getOrNull(decodeIssueAddress(reference.address))
    : null;
}

/** A reference's pull request, when it is one and its address reads as one. */
export function workflowReferencePullRequest(
  reference: WorkflowRunReference,
): PullRequestRef | null {
  return reference.kind === WorkflowReferenceKind.pullRequest
    ? Option.getOrNull(decodePullRequestAddress(reference.address))
    : null;
}

/**
 * What a reference is called in a chip: `#412` for an issue or pull request on a git host, a
 * tracker's own key such as `ENG-12`, and the title for a kind this client does not know.
 */
export function workflowReferenceLabel(reference: WorkflowRunReference): string {
  const pullRequest = workflowReferencePullRequest(reference);
  if (pullRequest !== null) return `#${pullRequest.number}`;
  const issue = workflowReferenceIssue(reference);
  if (issue !== null) return /^\d+$/.test(issue.key) ? `#${issue.key}` : issue.key;
  return reference.title === "" ? reference.kind : reference.title;
}

/** The references a step touched, in the order the run first touched them. */
export function workflowStepReferences(
  references: ReadonlyArray<WorkflowRunReference>,
  step: string,
): ReadonlyArray<WorkflowRunReference> {
  return references.filter((reference) => reference.steps.includes(step));
}

/** A step's time in one shape down a column: 0.3s, 9.7s, 12s, then minutes. */
export function workflowStepTime(ms: number): string {
  if (ms < 10_000 && ms % 1000 !== 0) return `${(Math.max(ms, 100) / 1000).toFixed(1)}s`;
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  return formatDuration(ms);
}

/**
 * The first sentence of a reply, as one line of plain text: a heading, list mark, inline code,
 * emphasis or link reads as its words.
 */
export function workflowOneLine(text: string): string {
  const line =
    text
      .split("\n")
      .map((candidate) => candidate.trim())
      .find((candidate) => candidate !== "" && !/^(#|```|\|)/.test(candidate))
      ?.replace(/^([-*>]|\d+\.)\s+/, "") ?? "";
  const plain = line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__|\*|_)(\S(?:.*?\S)?)\1/g, "$2");
  const end = plain.search(/[.!?](\s|$)/);
  return end === -1 ? plain : plain.slice(0, end + 1);
}
