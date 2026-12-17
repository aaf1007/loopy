import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ThreadId,
  ProviderInstanceId,
  studioWorkflowName,
  type ModelSelection,
  type StudioStep,
  type StudioDocument,
  type StudioGraph,
  type StudioStartInput,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import WorkflowsMigration from "../persistence/Migrations/110_Workflows.ts";
import StudioMigration from "../persistence/Migrations/113_StudioRuns.ts";
import {
  encodeSnapshot,
  resolveStudioGraph,
  unavailable,
  unavailableStepModel,
  type StudioSnapshot,
} from "../project/StudioSnapshot.ts";
import { makeStudioWorkflow } from "./StudioWorkflow.ts";
import { WorkflowAgents, type AgentResult } from "./WorkflowAgents.ts";
import { WorkflowForge, unavailable as noForge } from "./WorkflowForge.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import { Workflows } from "./Workflows.ts";

const projectId = ProjectId.make("studio");
const input: StudioStartInput = {
  projectId,
  id: "root",
  revision: 4,
  request: "Add a search filter",
  requestId: "run1",
};
const ref = {
  projectId,
  workflowId: input.id,
  revision: input.revision,
  snapshotId: input.requestId,
};
const options = { idempotencyKey: input.requestId, studio: true } as const;
function node(kind: StudioStep["kind"], id: string, patch: Partial<StudioStep> = {}): StudioStep {
  return {
    kind,
    id,
    name: id,
    text: "Do " + id,
    detail: "",
    first: "",
    second: "",
    position: { x: 0, y: 0 },
    ...patch,
  };
}
const link = (from: string, to: string, port: StudioGraph["links"][number]["port"] = "next") => ({
  from,
  to,
  port,
});
function document(
  id: string,
  nodes: StudioGraph["nodes"],
  links: StudioGraph["links"] = [],
): StudioDocument {
  return {
    id,
    name: id,
    archived: false,
    revision: 4,
    updatedAt: 1000,
    format: 2,
    graph: { nodes, links },
  };
}
const nested = node("process", "ship", { settings: { kind: "process", workflowId: "child" } });
const child = document(
  "child",
  [
    node("agent", "build", { settings: { kind: "agent", fresh: true } }),
    node("condition", "route", {
      settings: {
        kind: "condition",
        rule: { field: "result", operator: "equals", value: "built" },
      },
    }),
    node("stop", "success"),
    node("stop", "wrong"),
  ],
  [link("build", "route"), link("route", "success", "first"), link("route", "wrong", "second")],
);
const root = document(
  "root",
  [
    node("trigger", "init"),
    node("agent", "draft", { detail: "list risks" }),
    node("approval", "decision", { first: "Ship", second: "Revise" }),
    node("agent", "revise"),
    nested,
    node("hook", "note", {
      text: "reviewed",
      settings: {
        kind: "hook",
        on: "answered",
        action: "note",
        rule: { field: "decision", operator: "equals", value: "Ship" },
      },
    }),
    node("instructions", "guide", { sourcePath: "AGENTS.md" }),
  ],
  [
    link("init", "draft"),
    link("draft", "decision"),
    link("decision", "revise", "second"),
    link("revise", "decision"),
    link("decision", "ship", "first"),
    link("guide", "ship", "guidance"),
  ],
);

function resolver(documents: StudioDocument[]) {
  return {
    get: (id: string) => Effect.succeed(documents.find((doc) => doc.id === id) ?? null),
    read: (path: string) =>
      path === "AGENTS.md"
        ? Effect.succeed("Pin this guidance")
        : Effect.fail(unavailable("Missing")),
  };
}
it.effect("checks dependencies, workspace sources, event type and revision before any launch", () =>
  Effect.gen(function* () {
    const resolve = (docs: StudioDocument[], args = input) =>
      resolveStudioGraph(args, resolver(docs));
    const loop = document("child", [
      node("process", "back", { settings: { kind: "process", workflowId: "root" } }),
    ]);
    const chat = document(
      "child",
      [
        node("trigger", "chat", { settings: { kind: "trigger", on: "chat" } }),
        node("agent", "first"),
      ],
      [link("chat", "first")],
    );
    for (const [candidate, reason] of [
      [loop, "circular"],
      [chat, "trigger"],
      [{ ...child, archived: true }, "archived"],
    ] as const) {
      assert.include((yield* resolve([root, candidate]).pipe(Effect.flip)).message, reason);
    }
    assert.include(
      (yield* resolve([root, child], { ...input, revision: 2 }).pipe(Effect.flip)).message,
      "changed",
    );
    const bad = yield* resolveStudioGraph(input, {
      ...resolver([root, child]),
      read: () => Effect.fail(unavailable("No access")),
    }).pipe(Effect.flip);
    assert.equal(bad.message, "No access");
  }),
);

it.effect("enforces the nesting limit even if another branch visited a deep process first", () =>
  Effect.gen(function* () {
    const process = (workflowId: string) =>
      node("process", workflowId, { settings: { kind: "process", workflowId } });
    const entry = document("root", [process("leaf"), process("one")], [link("leaf", "one")]);
    const shared = document("leaf", [process("end")]);
    const end = document("end", [node("agent", "work")]);
    const chain = ["one", "two", "three", "four", "five", "six"];
    const links = chain.map((id, index) => document(id, [process(chain[index + 1] ?? "leaf")]));
    const docs = [entry, shared, end, ...links];
    assert.include(
      (yield* resolveStudioGraph(input, resolver(docs)).pipe(Effect.flip)).message,
      "eight levels",
    );
    const shorter = [...links.slice(0, 4), document("five", [process("leaf")])];
    const result = yield* resolveStudioGraph(input, resolver([entry, shared, end, ...shorter]));
    assert.lengthOf(result.documents, 8);
  }),
);

type Call = Parameters<WorkflowAgents["Service"]["start"]>[0];
const harness = Effect.fnUntraced(function* (
  docs: StudioDocument[],
  reply: (call: Call, index: number) => AgentResult,
  launch?: Pick<StudioSnapshot["launch"], "model" | "chat"> & { threadId?: ThreadId },
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const filename = yield* fileSystem.makeTempFileScoped();
  const database = NodeSqliteClient.layer({ filename });
  const sql = Context.get(yield* Layer.build(database), SqlClient.SqlClient);
  const calls: Call[] = [];
  const agents = WorkflowAgents.of({
    start: (call) =>
      Effect.sync(() => {
        calls.push(call);
        return { threadId: call.thread ?? "agent-" + calls.length, turnId: String(calls.length) };
      }),
    result: (turn) => Effect.succeed(reply(calls[Number(turn.turnId) - 1]!, Number(turn.turnId))),
    interrupt: () => Effect.succeed("stopped"),
  });
  const snapshot = yield* resolveStudioGraph(
    { ...input, ...(launch?.threadId ? { threadId: launch.threadId } : {}) },
    resolver(docs),
  );
  const encoded = yield* encodeSnapshot({
    ...snapshot,
    launch: {
      interactionMode: "default",
      runtimeMode: "approval-required",
      worktreePath: "/project/wt",
      ...(launch?.model ? { model: launch.model } : {}),
      ...(launch?.chat ? { chat: launch.chat } : {}),
    },
  });
  yield* Effect.gen(function* () {
    yield* WorkflowsMigration;
    yield* StudioMigration;
    const db = yield* SqlClient.SqlClient;
    yield* db`INSERT INTO studio_run_inputs(snapshot_id,project_id,workflow_id,revision,thread_id,snapshot_json) VALUES ('run1','studio','root',4,${launch?.threadId ?? null},${encoded})`;
  }).pipe(Effect.provide(database));
  const boot = <A, E>(use: Effect.Effect<A, E, Workflows>) =>
    Effect.raceFirst(
      Effect.scoped(
        use.pipe(
          Effect.provide(
            WorkflowEngine.layer([makeStudioWorkflow(sql)]).pipe(
              Layer.provide(Layer.succeed(WorkflowAgents, agents)),
              Layer.provide(Layer.succeed(WorkflowForge, noForge)),
              Layer.provide(database),
              Layer.provide(NodeCrypto.layer),
            ),
          ),
        ),
      ),
      Effect.forever(TestClock.adjust("1 second")),
    );
  return { calls, boot };
});
const done = (reply: string): AgentResult => ({ ending: "completed", reply, detail: "" });

it.effect("only streams the current thread's run and review to its composer", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("review");
    const doc = document(
      "root",
      [node("approval", "gate"), node("stop", "yes"), node("stop", "no")],
      [link("gate", "yes", "first"), link("gate", "no", "second")],
    );
    const { boot } = yield* harness([doc], () => done("unused"), {
      threadId,
      chat: { attachments: [] },
    });
    yield* boot(
      Effect.gen(function* () {
        const engine = yield* Workflows;
        const read = (target = { projectId, threadId }) =>
          engine.watchStudioThread(target).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
        const none = { workflows: [], runs: [], questions: [] };
        assert.deepStrictEqual(yield* read(), none);
        const { runId } = yield* engine.start(studioWorkflowName, { ...ref, threadId }, options);
        yield* engine.waitFor(runId, (run) => run.status === "waiting");
        const visible = yield* read();
        assert.deepStrictEqual(
          visible.runs.map((r) => r.runId),
          [runId],
        );
        assert.deepStrictEqual(
          visible.questions.map((q) => q.runId),
          [runId],
        );
        assert.deepStrictEqual(yield* read({ projectId, threadId: ThreadId.make("other") }), none);
        assert.deepStrictEqual(yield* read({ projectId: ProjectId.make("other"), threadId }), none);
        yield* engine.cancel(runId, "Done");
        const cancelled = yield* read();
        assert.isEmpty(cancelled.questions);
        assert.equal(cancelled.runs[0]?.status, "cancelled");
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "pins the model and sends attachments once per conversation, with fresh context only on the first turn",
  () =>
    Effect.gen(function* () {
      const model = { instanceId: ProviderInstanceId.make("devReplay"), model: "multi-turn" };
      const attachments = [
        {
          type: "file",
          id: "release-notes",
          name: "notes.txt",
          sizeBytes: 6,
          mimeType: "text/plain",
        },
      ] as const;
      const threadId = ThreadId.make("original");
      const doc = document(
        "root",
        [
          node("agent", "plan"),
          node("agent", "review", { settings: { kind: "agent", fresh: true } }),
          node("agent", "finish"),
        ],
        [link("plan", "review"), link("review", "finish")],
      );
      const { boot, calls } = yield* harness([doc], () => done("next"), {
        threadId,
        model,
        chat: { attachments, freshContext: true },
      });
      yield* boot(
        Effect.gen(function* () {
          const engine = yield* Workflows;
          const { runId } = yield* engine.start(studioWorkflowName, { ...ref, threadId }, options);
          const completed = yield* engine.waitFor(runId, (run) => run.endedAt !== null);
          assert.equal(completed.status, "completed");
          assert.deepStrictEqual(
            calls.map((item) => item.thread),
            [threadId, undefined, threadId],
          );
          assert.deepStrictEqual(
            calls.map((item) => item.studioMessage?.modelSelection),
            [model, model, model],
          );
          assert.deepStrictEqual(
            calls.map((item) => item.studioMessage?.attachments),
            [attachments, attachments, []],
          );
          assert.deepStrictEqual(
            calls.map((item) => !!item.studioMessage?.freshContext),
            [true, false, false],
          );
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("runs each agent step on its own model and everything else on the run's model", () =>
  Effect.gen(function* () {
    const pick = (model: string) => ({ instanceId: ProviderInstanceId.make("codex"), model });
    const [run, own, separate, inner] = [pick("run"), pick("own"), pick("separate"), pick("inner")];
    const agent = (id: string, settings?: { fresh: boolean; model?: ModelSelection }) =>
      node("agent", id, settings ? { settings: { kind: "agent", ...settings } } : {});
    const docs = [
      document(
        "root",
        [
          node("hook", "audit", { settings: { kind: "hook", on: "start", action: "agent" } }),
          agent("plan"),
          agent("review", { fresh: false, model: own }),
          agent("check", { fresh: true, model: separate }),
          node("process", "ship", { settings: { kind: "process", workflowId: "child" } }),
          agent("finish"),
        ],
        [
          link("plan", "review"),
          link("review", "check"),
          link("check", "ship"),
          link("ship", "finish"),
        ],
      ),
      document("child", [agent("build", { fresh: true, model: inner })]),
    ];
    // A new thread starts on `model`; a continued one switches with the message it is sent.
    const ranOn = (call: Call) => (call.thread ? call.studioMessage?.modelSelection : call.model);
    const expected = [run, run, own, separate, inner, run];
    for (const threadId of [undefined, ThreadId.make("chat")]) {
      const { boot, calls } = yield* harness(docs, () => done("ok"), {
        model: run,
        ...(threadId ? { threadId, chat: { attachments: [] } } : {}),
      });
      yield* boot(
        Effect.gen(function* () {
          const engine = yield* Workflows;
          const started = { ...ref, ...(threadId ? { threadId } : {}) };
          const { runId } = yield* engine.start(studioWorkflowName, started, options);
          assert.equal(
            (yield* engine.waitFor(runId, (r) => r.endedAt !== null)).status,
            "completed",
          );
          const conversation = threadId ?? "agent-2";
          assert.deepStrictEqual(
            calls.map((call) => call.thread),
            [undefined, threadId, conversation, undefined, undefined, conversation],
          );
          assert.deepStrictEqual(calls.map(ranOn), expected);
          if (threadId)
            assert.deepStrictEqual(
              calls.map((call) => call.studioMessage?.modelSelection),
              expected,
            );
        }),
      );
    }
    assert.equal(
      unavailableStepModel(docs, (model) => model !== inner),
      "child · build · inner is unavailable. Enable its provider or choose another model.",
    );
    assert.isUndefined(unavailableStepModel([root, child], () => false));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "restarts at a human review, ignores a stale approval and executes only the approved revision",
  () =>
    Effect.gen(function* () {
      const { boot, calls } = yield* harness([root, child], (_call, index) =>
        done(["plan", "revised plan", "built"][index - 1]!),
      );
      const { runId, first } = yield* boot(
        Effect.gen(function* () {
          const engine = yield* Workflows;
          assert.equal(
            (yield* engine
              .start(studioWorkflowName, ref, { idempotencyKey: "spoof" })
              .pipe(Effect.flip))._tag,
            "WorkflowInputError",
          );
          const { runId } = yield* engine.start(studioWorkflowName, ref, options);
          assert.equal((yield* engine.start(studioWorkflowName, ref, options)).runId, runId);
          const waiting = yield* engine.waitFor(
            runId,
            (run) => run.status === "waiting" && !!run.detail?.includes("decision"),
          );
          assert.deepStrictEqual(waiting.studio, ref);
          assert.lengthOf(calls, 1);
          assert.include(calls[0]!.prompt, input.request);
          assert.include(calls[0]!.prompt, "list risks");
          const [first] = yield* engine.questions;
          assert.isDefined(first);
          return { runId, first: first! };
        }),
      );
      yield* boot(
        Effect.gen(function* () {
          const engine = yield* Workflows;
          assert.equal((yield* engine.questions)[0]?.name, first.name);
          assert.equal(
            (yield* engine
              .signal({ runId, wait: first.name }, { choice: "Ship" }, { id: "early" })
              .pipe(Effect.flip))._tag,
            "WorkflowInputError",
          );
          assert.equal(
            (yield* engine.answer(runId, first.name, { choice: "Other" }).pipe(Effect.flip))._tag,
            "WorkflowInputError",
          );
          yield* engine.answer(runId, first.name, { choice: "Revise", reason: "Include mobile" });
          yield* engine.waitFor(
            runId,
            (run) =>
              run.status === "waiting" &&
              !!run.detail?.includes("decision") &&
              run.detail !== first.name,
          );
          const [second] = yield* engine.questions;
          assert.notEqual(first.name, second!.name);
          yield* engine.answer(runId, first.name, { choice: "Ship" });
          assert.lengthOf(calls, 2);
          assert.equal(calls[1]!.thread, "agent-1");
          assert.include(calls[1]!.prompt, "Include mobile");
          assert.include(calls[1]!.prompt, "plan");
          assert.equal((yield* engine.questions)[0]?.name, second!.name);
          yield* engine.answer(runId, second!.name, { choice: "Ship" });
          const completed = yield* engine.waitFor(runId, (run) => run.endedAt !== null);
          assert.equal(completed.status, "completed");
          assert.equal(completed.result, "Do success\n\nbuilt");
          assert.lengthOf(calls, 3);
          assert.include(calls[2]!.prompt, "revised plan");
          assert.include(calls[2]!.prompt, "Pin this guidance");
          assert.equal(calls[2]!.thread, undefined);
          assert.deepStrictEqual(calls[2]!.launch?.workspace, {
            type: "existing_worktree",
            worktreePath: "/project/wt",
          });
          const { steps } = yield* engine.get(runId);
          assert.deepStrictEqual(
            steps.filter((s) => s.name.includes("note")).map((s) => s.result),
            ["Skipped · rule did not match", "reviewed"],
          );
          assert.equal(
            steps.some((s) => s.name.includes("wrong")),
            false,
          );
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "runs each process instruction in order and forwards matching agent hook results once",
  () =>
    Effect.gen(function* () {
      const doc = document("root", [
        node("process", "release", { detail: "Collect changes\n\nDraft notes" }),
        node("hook", "review", {
          settings: {
            kind: "hook",
            on: "afterAgent",
            action: "agent",
            rule: { field: "result", operator: "contains", value: "changes" },
          },
        }),
      ]);
      const { boot, calls } = yield* harness([doc], (_call, index) =>
        done(["two changes", "list both fixes", "draft ready"][index - 1]!),
      );
      yield* boot(
        Effect.gen(function* () {
          const engine = yield* Workflows;
          const { runId } = yield* engine.start(studioWorkflowName, ref, options);
          const completed = yield* engine.waitFor(runId, (run) => run.endedAt !== null);
          assert.equal(completed.result, "draft ready");
          assert.lengthOf(calls, 3);
          assert.include(calls[0]!.prompt, "Do release\nCollect changes");
          assert.notInclude(calls[0]!.prompt, "Draft notes");
          assert.isUndefined(calls[1]!.thread);
          assert.include(calls[1]!.prompt, "Related step · Collect changes");
          assert.include(calls[1]!.prompt, "two changes");
          assert.equal(calls[2]!.thread, "agent-1");
          assert.include(calls[2]!.prompt, "Do release\nDraft notes");
          assert.include(calls[2]!.prompt, "Previous result\ntwo changes");
          assert.include(calls[2]!.prompt, "Hook result\nlist both fixes");
          const { steps } = yield* engine.get(runId);
          assert.equal(steps.at(-1)?.result, "Skipped · rule did not match");
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "requires a structured verdict before an agent validation can release the next step",
  () =>
    Effect.gen(function* () {
      const doc = document(
        "root",
        [node("agent", "draft"), node("validation", "proof"), node("agent", "publish")],
        [link("draft", "proof"), link("proof", "publish")],
      );
      for (const passed of [false, true]) {
        const summary = passed ? "all checks passed" : "missing tests";
        const { boot, calls } = yield* harness([doc], (call) =>
          call.outputSchema ? { ...done("checked"), output: { passed, summary } } : done("ready"),
        );
        yield* boot(
          Effect.gen(function* () {
            const engine = yield* Workflows;
            const { runId } = yield* engine.start(studioWorkflowName, ref, options);
            const ended = yield* engine.waitFor(runId, (run) => run.endedAt !== null);
            assert.equal(ended.status, passed ? "completed" : "stopped");
            assert.lengthOf(calls, passed ? 3 : 2);
            assert.isUndefined(calls[1]!.thread);
            assert.include(calls[1]!.prompt, "Previous result\nready");
            if (passed) {
              assert.equal(calls[2]!.thread, "agent-1");
              assert.include(calls[2]!.prompt, summary);
            } else assert.include(ended.detail, summary);
          }),
        );
      }
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "marks truncated approval previews without splitting an emoji or changing the next step",
  () =>
    Effect.gen(function* () {
      const doc = document(
        "root",
        [
          node("agent", "draft"),
          node("approval", "gate"),
          node("agent", "publish"),
          node("stop", "end"),
        ],
        [link("draft", "gate"), link("gate", "publish", "first"), link("gate", "end", "second")],
      );
      const prefix = "a".repeat(3999);
      const full = prefix + "🚀 evidence";
      const { boot, calls } = yield* harness([doc], () => done(full));
      yield* boot(
        Effect.gen(function* () {
          const engine = yield* Workflows;
          const { runId } = yield* engine.start(studioWorkflowName, ref, options);
          yield* engine.waitFor(
            runId,
            (run) => run.status === "waiting" && !!run.detail?.includes("gate"),
          );
          const [question] = yield* engine.questions;
          assert.deepStrictEqual(question!.request, {
            title: "Do gate",
            choices: ["Approve", "Revise"],
            data: { body: prefix + "\n\n[truncated]" },
          });
          yield* engine.answer(runId, question!.name, { choice: "Approve" });
          const ended = yield* engine.waitFor(runId, (run) => run.endedAt !== null);
          assert.equal(ended.result, full);
          assert.include(calls[1]!.prompt, full);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("retries a failed step without repeating earlier work and can cancel a waiting run", () =>
  Effect.gen(function* () {
    const doc = document(
      "root",
      [
        node("agent", "before"),
        node("agent", "failure"),
        node("approval", "gate"),
        node("stop", "end"),
      ],
      [
        link("before", "failure"),
        link("failure", "gate"),
        link("gate", "end", "first"),
        link("gate", "end", "second"),
      ],
    );
    const { boot, calls } = yield* harness([doc], (_call, i) =>
      i === 2 ? { ending: "stopped", detail: "interrupted", reply: "" } : done("ok"),
    );
    yield* boot(
      Effect.gen(function* () {
        const engine = yield* Workflows;
        const { runId } = yield* engine.start(studioWorkflowName, ref, options);
        const paused = yield* engine.waitFor(runId, (run) => run.status === "paused");
        assert.isNull(paused.resumesAt);
        assert.lengthOf(calls, 2);
        yield* engine.resume(runId);
        yield* engine.waitFor(
          runId,
          (run) => run.status === "waiting" && !!run.detail?.includes("gate"),
        );
        assert.lengthOf(calls, 3);
        assert.equal(calls[1]!.origin.step, calls[2]!.origin.step);
        yield* engine.cancel(runId, "Changed my mind");
        assert.equal((yield* engine.get(runId)).run.status, "cancelled");
        assert.isEmpty(yield* engine.questions);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
