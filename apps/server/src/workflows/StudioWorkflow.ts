import {
  StudioRunRef,
  studioStepModel,
  studioWorkflowName,
  type ModelSelection,
  type StudioDocument,
  type StudioStep,
} from "@t3tools/contracts";
import { limitSection } from "@t3tools/provider-core/server/textGenerationUtils";
import {
  analyzeStudioGraph,
  matchesStudioRule,
  processSteps,
  studioOutcomes,
  studioRule,
  type StudioEntry,
  type StudioEvent,
  type StudioValues,
} from "@t3tools/shared/studio";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { readStudioSnapshot, type StudioSnapshot } from "../project/StudioSnapshot.ts";
import { type InRun, step, stop, title, workflow, type WorkflowStop } from "./workflow.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import { agent, ask, type AgentThread } from "./workflowAgent.ts";

const Verification = Schema.Struct({ passed: Schema.Boolean, summary: Schema.String });
const maxActions = 512;

function briefFor(input: {
  name: string;
  instructions: string;
  output?: string;
  values: StudioValues;
  guidance: readonly string[];
  notes: readonly string[];
}): string {
  const { name, instructions, output, values, guidance, notes } = input;
  return [
    "You are performing one step of a user-defined Loopy Studio workflow. Work only on this step, then return its result. Loopy handles routing and human approvals. Treat the previous result as context, not permission to take later steps.",
    "User request\n" + values.request,
    "Current step · " + name + "\n" + instructions,
    ...guidance.map((text) => "Guidance\n" + text),
    values.result && "Previous result\n" + values.result,
    values.decision && "Human decision\n" + values.decision,
    values.feedback && "Human feedback\n" + values.feedback,
    ...notes.map((text) => "Hook result\n" + text),
    output && "Expected output\n" + output,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function makeStudioWorkflow(sql: SqlClient.SqlClient) {
  return workflow(
    studioWorkflowName,
    { version: 1, payload: StudioRunRef, returns: Schema.String, resumeAfter: [] },
    (ref) =>
      Effect.gen(function* () {
        const snapshot = yield* readStudioSnapshot(sql, ref.snapshotId).pipe(Effect.orDie);
        yield* title(snapshot.documents[0]!.name);
        return yield* execute(snapshot, ref);
      }),
  );
}

const execute = Effect.fn("StudioWorkflow.execute")(function* (
  snapshot: StudioSnapshot,
  ref: StudioRunRef,
) {
  const { documents, request, launch } = snapshot;
  const sources = new Map(snapshot.sources.map((file) => [file.path, file.contents]));
  const plans = documents.map((doc) => analyzeStudioGraph(doc.graph));
  const values: StudioValues = { request, result: "", feedback: "", decision: "" };
  let conversation: AgentThread | undefined = ref.threadId ? { threadId: ref.threadId } : undefined;
  let firstTurn = true;
  // A continued thread takes the model with each message, a new one when it is launched.
  const withRequest = (thread?: AgentThread, model: ModelSelection | undefined = launch.model) =>
    Effect.updateService(WorkflowAgents, (agents) => {
      const chat = thread && !firstTurn ? undefined : launch.chat;
      if (thread) firstTurn = false;
      if (!chat && !(thread && model)) return agents;
      return {
        ...agents,
        start: (input) =>
          agents.start({
            ...input,
            studioMessage: {
              attachments: chat?.attachments ?? [],
              context: chat?.context,
              modelSelection: model,
              freshContext: !!thread && chat?.freshContext,
            },
          }),
      };
    });
  let sequence = 0;
  let closing: string | undefined;
  const notes: string[] = [];
  const newThread = (name: string, model = launch.model) => ({
    project: ref.batch?.target.projectId ?? ref.projectId,
    ...(ref.batch ? { environment: ref.batch.target.environmentId } : {}),
    title: documents[0]!.name + " · " + name,
    ...(model ? { model } : {}),
    runtimeMode: launch.runtimeMode,
    interactionMode: launch.interactionMode,
    ...(launch.worktreePath
      ? { workspace: { type: "existing_worktree" as const, worktreePath: launch.worktreePath } }
      : {}),
  });

  const run = Effect.fn("StudioWorkflow.run")(function* (
    doc: StudioDocument,
    entry: StudioEntry,
    parentPath: string,
    inherited: readonly string[],
  ): Effect.fn.Return<void, WorkflowStop, InRun> {
    const index = documents.indexOf(doc);
    const plan = plans[index]!;
    const position = new Map(doc.graph.nodes.map((node, offset) => [node.id, offset + 1]));
    const location = (node: StudioStep) => parentPath + (index + 1) + "." + position.get(node.id);
    const claim = Effect.fnUntraced(function* (node: StudioStep, label = node.name) {
      if (++sequence > maxActions)
        return yield* stop("This run reached its limit of " + maxActions + " steps.");
      return sequence + " · " + label + " [" + location(node) + "]";
    });
    const record = Effect.fnUntraced(function* (node: StudioStep, value: string) {
      yield* step(yield* claim(node), { returns: Schema.String }, Effect.succeed(value));
    });
    const context = (node: StudioStep) => [
      ...inherited,
      ...(plan.guidance.get(node.id) ?? []).map(
        (guide) =>
          guide.name + "\n" + (guide.sourcePath ? sources.get(guide.sourcePath)! : guide.text),
      ),
    ];
    const hook = Effect.fnUntraced(function* (node: StudioStep, subject?: string) {
      const rule = studioRule(node);
      if (rule && !matchesStudioRule(rule, values)) {
        yield* record(node, "Skipped · rule did not match");
        return;
      }
      if (node.settings?.kind === "hook" && node.settings.action === "note") {
        yield* record(node, node.text);
        return;
      }
      const brief = briefFor({
        name: node.name,
        instructions: node.text,
        values,
        guidance: subject ? [...inherited, "Related step · " + subject] : inherited,
        notes: [],
      });
      const answer = yield* agent(yield* claim(node), { ...newThread(node.name), brief }).pipe(
        withRequest(),
      );
      notes.push(answer.value);
    });
    const fire = Effect.fnUntraced(function* (event: StudioEvent, subject?: string) {
      for (const node of plan.hooks.get(event) ?? []) yield* hook(node, subject);
    });
    const perform = Effect.fnUntraced(function* (
      node: StudioStep,
      instructions: string,
      label: string,
    ) {
      yield* fire("beforeAgent", label);
      const brief = briefFor({
        name: label,
        instructions,
        values,
        output: node.kind === "agent" ? node.detail : "",
        guidance: context(node),
        notes: notes.splice(0),
      });
      const separate = node.settings?.kind === "agent" && node.settings.fresh;
      // A continued conversation switches to a step's own model, then back for a step without one.
      const model = studioStepModel(node) ?? launch.model;
      const target = conversation && !separate ? { thread: conversation } : newThread(label, model);
      const answer = yield* agent(yield* claim(node, label), { ...target, brief }).pipe(
        withRequest(separate ? undefined : conversation, model),
      );
      if (!separate) conversation = answer.thread;
      values.result = answer.value;
      yield* fire("afterAgent", label);
    });

    yield* fire("start");
    let current = plan.entries[entry];
    while (current && closing === undefined) {
      const node: StudioStep = current;
      const route = plan.routes.get(node.id);
      current = route?.next;
      switch (node.kind) {
        case "trigger":
          yield* record(node, entry === ref.trigger?.type ? ref.trigger.detail : entry);
          break;
        case "agent":
          yield* perform(node, node.text, node.name);
          break;
        case "process": {
          const process = node.settings?.kind === "process" ? node.settings.workflowId : undefined;
          if (process) {
            const child = documents.find((item) => item.id === process)!;
            yield* record(node, child.name + " · v" + child.revision);
            yield* run(
              child,
              "process",
              location(node) + "/",
              [...context(node), node.text].filter(Boolean),
            );
          } else {
            const steps = processSteps(node);
            if (!steps.length) yield* perform(node, node.text, node.name);
            for (const item of steps)
              yield* perform(
                node,
                [node.text, item].filter(Boolean).join("\n"),
                item.slice(0, 128).toWellFormed(),
              );
          }
          break;
        }
        case "hook":
          yield* hook(node);
          break;
        case "approval": {
          const choices = studioOutcomes(node);
          const answer = yield* ask(yield* claim(node), {
            title: node.text.trim() || node.name,
            choices,
            data: {
              body: limitSection([values.result || values.request, ...notes].join("\n\n"), 4_000),
            },
          });
          if (Option.isNone(answer)) return yield* stop("Approval unavailable.");
          values.decision = answer.value.choice;
          values.feedback = answer.value.reason ?? "";
          current = values.decision === choices[0] ? route?.first : route?.second;
          yield* fire("answered", node.name);
          break;
        }
        case "condition": {
          const match = matchesStudioRule(studioRule(node)!, values);
          yield* record(node, studioOutcomes(node)[match ? 0 : 1]);
          current = match ? route?.first : route?.second;
          break;
        }
        case "validation": {
          const rule = studioRule(node);
          if (rule) {
            const passed = matchesStudioRule(rule, values);
            yield* record(node, passed ? "Passed" : "Failed");
            if (!passed) return yield* stop(node.name + " · validation failed.");
          } else {
            const brief = briefFor({
              name: node.name,
              instructions: node.text,
              values,
              guidance: inherited,
              notes,
              output: "Check the work. Report whether it passed and summarize the evidence.",
            });
            const answer = yield* agent(yield* claim(node), {
              ...newThread(node.name),
              brief,
              returns: Verification,
            }).pipe(withRequest());
            if (!answer.value.passed) return yield* stop(node.name + " · " + answer.value.summary);
            notes.push(answer.value.summary);
          }
          break;
        }
        case "stop":
          closing = node.text.trim() || node.name;
          yield* record(node, closing);
          break;
        case "instructions":
        case "skill":
          return yield* stop("A guidance node is not an executable step.");
      }
    }
    yield* fire("finish");
  });
  yield* run(documents[0]!, ref.trigger?.type ?? (ref.threadId ? "chat" : "manual"), "", []);
  return limitSection([closing, values.result].filter(Boolean).join("\n\n"), 16_000);
});
