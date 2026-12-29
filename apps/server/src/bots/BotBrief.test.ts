import { assert, it } from "@effect/vitest";
import {
  BotError,
  ProjectId,
  ThreadId,
  type BotBriefInput,
  type OrchestrationProjectShell,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadShellSnapshot,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Brief from "./BotBrief.ts";
import * as Bots from "./BotService.ts";

const store = ProjectId.make("store");
const docs = ProjectId.make("docs");
const excluded = ProjectId.make("excluded");
const request = { id: "loopy", revision: 3, projectIds: [store, docs, store] };
const stamp = "1970-01-01T00:00:00.000Z";
const approval = { pendingRuntimeRequest: { id: "choice", kind: "command" } };
function shell(projectId: ProjectId, title: string, fields: Record<string, unknown> = {}) {
  return {
    id: ThreadId.make(title),
    projectId,
    title,
    lineage: {
      rootThreadId: ThreadId.make(title),
      relationshipToParent: null,
      parentThreadId: null,
    },
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    pullRequests: [],
    updatedAt: DateTime.makeUnsafe(stamp),
    ...fields,
  } as unknown as OrchestrationV2ThreadShell;
}
const checks = (syncedAt: string) => ({
  pullRequests: [
    {
      host: "github.com",
      repository: "test/shop",
      number: 7,
      source: "created",
      url: "https://github.com/test/shop/pull/7",
      linkedAt: stamp,
      stack: null,
      snapshot: {
        title: "Release",
        headBranch: "test",
        baseBranch: "main",
        isDraft: false,
        state: "open",
        updatedAt: stamp,
        syncedAt,
        checksState: "failing",
      },
    },
  ],
});
function fixture(options: { revoke?: boolean; remove?: boolean; askUser?: boolean } = {}) {
  let versionReads = 0;
  let allowedReads = 0;
  const reads: ProjectId[] = [];
  const layer = Layer.mergeAll(
    Layer.mock(Bots.BotService)({
      requireRevision: (input) =>
        Effect.suspend(() => {
          assert.strictEqual(input.revision, 3);
          versionReads++;
          if (options.revoke && versionReads > 1)
            return Effect.fail(new BotError({ code: "denied", message: "Access changed." }));
          return Effect.undefined;
        }),
    }),
    Layer.mock(ProjectStore.ProjectStoreV2)({
      listShells: (optionsIn) =>
        Effect.sync(() => {
          assert.deepEqual(optionsIn?.projectIds, [store, docs]);
          return (++allowedReads === 2 && options.remove ? [docs] : [store, docs]).map(
            (id) => ({ id, archivedAt: null }) as OrchestrationProjectShell,
          );
        }),
    }),
    Layer.mock(Orchestrator.OrchestratorV2)({
      getShellSnapshot: (scope) =>
        Effect.sync(() => {
          const id = scope!.projectId!;
          reads.push(id);
          const threads =
            id === store
              ? [
                  shell(store, "parent", approval),
                  shell(store, "child", {
                    ...approval,
                    lineage: {
                      rootThreadId: "parent",
                      parentThreadId: "parent",
                      relationshipToParent: "subagent",
                    },
                  }),
                  ...(options.askUser
                    ? [
                        shell(store, "child-approval-needed", {
                          pendingRuntimeRequest: {
                            id: "decision",
                            kind: "user_input",
                            userOnly: true,
                          },
                          lineage: {
                            rootThreadId: "parent",
                            parentThreadId: "parent",
                            relationshipToParent: "subagent",
                          },
                        }),
                      ]
                    : []),
                  shell(store, "running", {
                    status: "running",
                    latestRunId: "run",
                    activeRunId: "run",
                  }),
                  shell(store, "archived", { ...approval, archivedAt: stamp }),
                  shell(store, "home", { ...approval, bot: { home: true } }),
                  shell(store, "stale", checks("1969-12-29T00:00:00.000Z")),
                  shell(excluded, "confidential", approval),
                ]
              : [shell(docs, "checks", checks(stamp)), shell(docs, "unrelated", approval)];
          return { threads } as unknown as OrchestrationV2ThreadShellSnapshot;
        }),
    }),
  );
  const run = (input: BotBriefInput) =>
    Brief.make.pipe(
      Effect.flatMap((service) => service.read(input)),
      Effect.provide(layer),
    );
  return {
    layer,
    run,
    read: run(request),
    reads,
  };
}

it.effect(
  "reads only selected active shells, deduplicates within families and ranks the first three",
  () =>
    Effect.gen(function* () {
      const service = fixture();
      const result = yield* service.read;
      assert.deepEqual(service.reads.sort(), [docs, store]);
      assert.deepEqual(
        result.items.map((item) => [item.title, item.reason]),
        [
          ["child", "approval"],
          ["unrelated", "approval"],
          ["checks", "checks"],
        ],
      );
      assert.strictEqual(result.total, 4);
      assert.strictEqual(result.working, 1);
      assert.notInclude(JSON.stringify(result), "confidential");
    }),
);
it.effect("returns the host's offset for each shown time when a project brief names its zone", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2027-07-01T12:00:00.000Z"));
    const { run } = fixture();
    const result = yield* run({ ...request, timeZone: "America/New_York" });
    assert.deepEqual(result.hostOffsetsMs, {
      "2027-07-01T12:00:00.000Z": -4 * 3_600_000,
      [stamp]: -5 * 3_600_000,
    });
    assert.notProperty(yield* run(request), "hostOffsetsMs");
    // A device can know a newer zone than this host. Its project statuses are still valid.
    const unknown = yield* run({ ...request, timeZone: "bad-zone" });
    assert.strictEqual(unknown.total, result.total);
    assert.notProperty(unknown, "hostOffsetsMs");
  }),
);
it.effect("links a delegated user-only request to its source without counting it as working", () =>
  Effect.gen(function* () {
    const result = yield* fixture({ askUser: true }).read;
    assert.strictEqual(result.working, 1);
    assert.strictEqual(result.total, 5);
    assert.strictEqual(
      result.items.find((item) => item.threadId === "child-approval-needed")?.reason,
      "question",
    );
  }),
);
it.effect("discards project data on removal and marks the source unavailable", () =>
  Effect.gen(function* () {
    const result = yield* fixture({ remove: true }).read;
    assert.deepEqual(result.unavailable, [store]);
    assert.strictEqual(result.working, 0);
    assert.deepEqual(
      result.items.map((item) => item.projectId),
      [docs, docs],
    );
  }),
);
it.effect("checks the bot again before releasing any result", () =>
  Effect.gen(function* () {
    assert.strictEqual((yield* fixture({ revoke: true }).read.pipe(Effect.flip)).code, "denied");
  }),
);

it.effect("rechecks a standing grant before each project read and again before delivery", () =>
  Effect.gen(function* () {
    const { layer, reads } = fixture();
    const { scoped } = yield* Brief.make.pipe(Effect.provide(layer));
    let valid = true;
    const guard = Effect.suspend(() =>
      valid ? Effect.void : Effect.fail(new BotError({ code: "denied", message: "Revoked." })),
    );
    const read = scoped([store, docs], guard);
    valid = false;
    assert.strictEqual((yield* read.pipe(Effect.flip)).code, "denied");
    assert.isEmpty(reads);
    const revoking = Effect.suspend(() =>
      reads.length
        ? Effect.fail(new BotError({ code: "denied", message: "Revoked." }))
        : Effect.void,
    );
    assert.strictEqual((yield* scoped([store, docs], revoking).pipe(Effect.flip)).code, "denied");
    assert.isAtLeast(reads.length, 1);
  }),
);
