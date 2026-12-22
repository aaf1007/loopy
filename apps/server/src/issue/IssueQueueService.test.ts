import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  IssueOperationError,
  IssueQueueId,
  type IssueQueue,
  type IssueQueueNodeId,
  type IssueQueuePreviewInput,
  type IssueQueueStartInput,
  type IssueState,
  IssueTrackerKind,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ProviderInstanceId,
  type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ThreadIssueService from "../orchestration-v2/ThreadIssueService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import type { IssueQueueChange } from "./issueQueueGraph.ts";
import * as IssueQueueService from "./IssueQueueService.ts";
import * as IssueService from "./IssueService.ts";

const projectId = ProjectId.make("project");
const queueId = IssueQueueId.make("11111111-aaaa-4bbb-8ccc-222222222222");
const OPEN: IssueState = { category: "open", name: "Open" };
const DONE: IssueState = { category: "closed", name: "Closed", closeReason: "completed" };
const id = (key: number) => `acme/web#${key}` as IssueQueueNodeId;

interface FakeIssue {
  state: IssueState;
  blockedBy: ReadonlyArray<number>;
  hiddenBlockers: number;
  changes: ReadonlyArray<IssueQueueChange>;
}

const layerGit = GitVcsDriver.layer.pipe(
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-issue-queue-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

/**
 * A remote and a clone of it on disk, a GitHub that says what the test tells it, and a launcher
 * that makes the worktree and stops there. Each `serve` is the server after a restart.
 */
const world = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "issue-queue-" }));
  const remote = path.join(root, "remote");
  const clone = path.join(root, "clone");
  const run = (cwd: string, ...args: ReadonlyArray<string>) =>
    git
      .execute({ operation: "issue-queue-test", cwd, args })
      .pipe(Effect.map((result) => result.stdout.trim()));
  yield* fs.makeDirectory(remote);
  yield* run(remote, "init", "-b", "main");
  yield* run(remote, "config", "user.email", "queue@example.test");
  yield* run(remote, "config", "user.name", "Queue");
  /** What a squash merge leaves: one new commit on the branch it was merged into. */
  const merge = Effect.fnUntraced(function* (file: string, branch = "main") {
    yield* run(remote, "checkout", "-q", "-B", branch, branch).pipe(
      Effect.catch(() => run(remote, "checkout", "-q", "-b", branch)),
    );
    yield* fs.writeFileString(path.join(remote, file), `${file}\n`);
    yield* run(remote, "add", ".");
    yield* run(remote, "commit", "-q", "-m", file);
    return yield* run(remote, "rev-parse", "HEAD");
  });
  yield* merge("README.md");
  yield* run(root, "clone", "-q", remote, clone);

  const issues = new Map<number, FakeIssue>();
  const issue = (key: number, fields: Partial<FakeIssue> = {}) =>
    issues.set(key, {
      state: OPEN,
      blockedBy: [],
      hiddenBlockers: 0,
      changes: [],
      ...issues.get(key),
      ...fields,
    });
  const merged = (number: number, sha: string): IssueQueueChange => ({
    number,
    url: `https://github.com/acme/web/pull/${number}`,
    state: "merged",
    mergeCommitSha: sha,
  });
  const link = (key: string | number) => ({
    key: String(key),
    displayKey: `#${key}`,
    title: `Issue ${key}`,
    url: `https://github.com/acme/web/issues/${key}`,
  });

  const shells = new Map<ThreadId, OrchestrationV2ThreadShell>();
  const launched: ThreadLaunchService.ThreadLaunchInput[] = [];
  const interrupted: ThreadId[] = [];
  const pullRequests = new Map<number, string>();
  const hooks = {
    before: Effect.void as Effect.Effect<void>,
    after: Effect.void as Effect.Effect<void>,
  };
  const setThread = (key: number, fields: Partial<OrchestrationV2ThreadShell>, attempt = 1) => {
    const threadId = `issue-queue:${queueId}:${key}:${attempt}` as ThreadId;
    shells.set(threadId, { ...shells.get(threadId)!, ...fields });
  };

  const layerDoubles = Layer.mergeAll(
    Layer.mock(IssueService.IssueService)({
      dependencies: (ref) => {
        const found = issues.get(Number(ref.key));
        return found === undefined
          ? Effect.fail(
              new IssueOperationError({
                operation: "dependencies",
                reason: "not-found",
                detail: "Not found, or not yours to see.",
              }),
            )
          : Effect.succeed({
              ...link(ref.key),
              ...found,
              blockedBy: found.blockedBy.map((key) => ({
                ...link(key),
                scope: "acme/web",
                state: OPEN,
              })),
              host: "github.com",
              scope: ref.scope,
              writable: true,
            });
      },
    }),
    Layer.mock(PullRequestService.PullRequestService)({
      detail: ({ number }) =>
        Effect.succeed({ state: "merged", mergeCommitSha: pullRequests.get(number) } as never),
    }),
    Layer.mock(ProjectService.ProjectService)({
      getById: () => Effect.succeedSome({ id: projectId, workspaceRoot: clone } as never),
    }),
    Layer.mock(ThreadIssueService.ThreadIssueService)({
      link: () => Effect.succeed({ alreadyLinked: false }),
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      streamDomainEvents: Stream.never,
      isProviderInstanceEnabledForProject: () => Effect.succeed(true),
      getThreadShell: (threadId) => Effect.sync(() => shells.get(threadId) ?? null),
      interruptThread: ({ threadId }) =>
        Effect.sync(() => {
          interrupted.push(threadId);
          shells.set(threadId, { ...shells.get(threadId)!, status: "interrupted" });
          return { type: "no_active_run" as const };
        }),
    }),
    Layer.mock(ThreadLaunchService.ThreadLaunchService)({
      launch: Effect.fnUntraced(function* (input) {
        yield* hooks.before;
        const threadId = input.threadId!;
        const strategy = input.workspaceStrategy;
        if (strategy.type !== "worktree") return yield* Effect.die("Expected a worktree.");
        if (!shells.has(threadId)) {
          launched.push(input);
          const { worktree } = yield* git
            .createWorktree({
              cwd: clone,
              refName: strategy.baseRef,
              newRefName: strategy.branch!,
              baseRefName: strategy.baseRef,
              path: null,
            })
            .pipe(Effect.orDie);
          shells.set(threadId, {
            id: threadId,
            status: "running",
            branch: strategy.branch!,
            worktreePath: worktree.path,
            deletedAt: null,
          } as OrchestrationV2ThreadShell);
        }
        yield* hooks.after;
        return { threadId, resumed: false, projection: {} as never };
      }),
    }),
  );
  const database = yield* Layer.build(
    NodeSqliteClient.layer({ filename: yield* fs.makeTempFileScoped() }),
  );
  const serve = <A, E>(
    use: (service: {
      readonly queues: IssueQueueService.IssueQueueService["Service"];
      readonly view: Effect.Effect<IssueQueue>;
      /** A minute later, when every queue is due again. */
      readonly later: Effect.Effect<void>;
    }) => Effect.Effect<A, E>,
  ) =>
    Effect.gen(function* () {
      const queues = yield* IssueQueueService.IssueQueueService;
      return yield* use({
        queues,
        view: queues.subscribe.pipe(
          Stream.runHead,
          Effect.map((list) => (list._tag === "Some" ? list.value.queues[0]! : undefined!)),
          Effect.orDie,
        ),
        later: TestClock.adjust("1 minute").pipe(Effect.andThen(queues.sweep)),
      });
    }).pipe(
      Effect.provide(IssueQueueService.layerService.pipe(Layer.provide(layerDoubles))),
      Effect.provide(database),
    );
  const request = (
    keys: ReadonlyArray<number>,
    fields: Partial<IssueQueuePreviewInput> = {},
  ): IssueQueuePreviewInput => ({
    projectId,
    tracker: IssueTrackerKind.make("github"),
    host: "github.com",
    scope: "acme/web",
    issues: keys.map((key) => ({ key: String(key) })),
    ...fields,
  });
  /** Reviews and starts in one go, as a user who agrees with what they see does. */
  const begin = (
    queues: IssueQueueService.IssueQueueService["Service"],
    keys: ReadonlyArray<number>,
    fields: Partial<IssueQueueStartInput> = {},
  ) =>
    Effect.gen(function* () {
      const input = request(keys, fields);
      const { baseBranch, fingerprint } = yield* queues.preview(input);
      const start: IssueQueueStartInput = {
        ...input,
        queueId,
        baseBranch,
        fingerprint,
        maxRunning: 2,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
        runtimeMode: "approval-required",
        instructions: "Keep it small.",
        ...fields,
      };
      yield* queues.start(start);
      return start;
    });
  return {
    fs,
    path,
    run,
    clone,
    remote,
    merge,
    issue,
    merged,
    pullRequests,
    setThread,
    shells,
    launched,
    interrupted,
    hooks,
    serve,
    request,
    begin,
  };
});

const keysOf = (launches: ReadonlyArray<ThreadLaunchService.ThreadLaunchInput>) =>
  launches.map((input) => Number(input.threadId!.split(":").at(-2)));
const waitsOf = (queue: IssueQueue, key: number) =>
  queue.tasks
    .find((task) => task.id === id(key))!
    .waits.map((wait) => [Number(wait.id.split("#")[1]), wait.reason]);
const statusesOf = (queue: IssueQueue) =>
  Object.fromEntries(queue.tasks.map((task) => [task.key, task.status]));

it.layer(layerGit)("IssueQueueService", (it) => {
  it.effect("starts a dependent only when both prerequisites' changes are in its base", () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.issue(1);
      w.issue(2);
      w.issue(3, { blockedBy: [1, 2] });
      const first = yield* w.run(w.remote, "rev-parse", "HEAD");
      yield* w.serve(({ queues, view, later }) =>
        Effect.gen(function* () {
          yield* w.begin(queues, [1, 2, 3]);
          expect(w.launched).toEqual([]);
          yield* queues.sweep;
          expect(keysOf(w.launched)).toEqual([1, 2]);
          const started = yield* view;
          expect(new Set(started.tasks.slice(0, 2).map((task) => task.worktreePath)).size).toBe(2);
          expect(started.tasks.map((task) => task.baseCommit)).toEqual([first, first, null]);
          expect(waitsOf(started, 3)).toEqual([
            [1, "running"],
            [2, "running"],
          ]);

          // The agents finish. Nothing has reached the base.
          w.setThread(1, { status: "completed" });
          w.setThread(2, { status: "completed" });
          yield* later;
          expect(waitsOf(yield* view, 3)).toEqual([
            [1, "issue-open"],
            [2, "issue-open"],
          ]);

          // One is closed with nothing merged; the other's change went to another branch.
          w.issue(1, { state: DONE });
          w.issue(2, { state: DONE, changes: [w.merged(12, yield* w.merge("two", "release"))] });
          yield* later;
          expect(waitsOf(yield* view, 3)).toEqual([
            [1, "no-merged-change"],
            [2, "not-on-base"],
          ]);

          w.issue(1, { changes: [w.merged(11, yield* w.merge("one.txt"))] });
          yield* later;
          expect(waitsOf(yield* view, 3)).toEqual([[2, "not-on-base"]]);
          expect(keysOf(w.launched)).toEqual([1, 2]);

          const both = yield* w.merge("two.txt");
          w.issue(2, { changes: [w.merged(12, both)] });
          yield* later;
          expect(keysOf(w.launched)).toEqual([1, 2, 3]);
          const task = (yield* view).tasks[2]!;
          expect(task).toMatchObject({ status: "running", baseCommit: both, attempt: 1 });
          expect(yield* w.fs.exists(w.path.join(task.worktreePath!, "one.txt"))).toBe(true);
          expect(yield* w.fs.exists(w.path.join(task.worktreePath!, "two.txt"))).toBe(true);
          expect(w.launched[2]).toMatchObject({
            runtimeMode: "approval-required",
            modelSelection: { instanceId: "codex", model: "gpt-5.5" },
          });
          // Later pull requests from the task's branch target the queue's base.
          expect(
            yield* w.run(w.clone, "config", "--get-regexp", `^branch\\.${task.branch}\\.t3-`),
          ).toBe(
            `branch.${task.branch}.t3-merge-base main\nbranch.${task.branch}.t3-merge-base-ref refs/remotes/origin/main`,
          );
        }),
      );
    }),
  );

  it.effect("keeps a failed prerequisite's dependents back while unrelated work goes on", () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.issue(1);
      w.issue(2, { blockedBy: [1] });
      w.issue(3);
      yield* w.serve(({ queues, view, later }) =>
        Effect.gen(function* () {
          yield* w.begin(queues, [1, 2, 3], { maxRunning: 1 });
          yield* queues.sweep;
          expect(keysOf(w.launched)).toEqual([1]);
          w.setThread(1, { status: "failed", lastError: "Out of credit" });
          yield* later;
          expect(keysOf(w.launched)).toEqual([1, 3]);
          const stuck = yield* view;
          expect(statusesOf(stuck)).toEqual({ 1: "failed", 2: "waiting", 3: "running" });
          expect(stuck.tasks[0]!.error).toBe("Out of credit");
          expect(waitsOf(stuck, 2)).toEqual([[1, "failed"]]);

          const retry = {
            queueId,
            action: "retry-task",
            taskId: id(1),
            attempt: 1,
          } as const;
          yield* queues.act(retry);
          yield* queues.act(retry);
          yield* queues.sweep;
          expect(keysOf(w.launched)).toEqual([1, 3]);
          w.setThread(3, { status: "completed" });
          yield* later;
          yield* later;
          expect(keysOf(w.launched)).toEqual([1, 3, 1]);
          expect(new Set(w.launched.map((input) => input.threadId)).size).toBe(3);
          // A click that was already answered cannot start a third attempt.
          expect((yield* Effect.flip(queues.act(retry))).detail).toMatch(/changed/);
        }),
      );
    }),
  );

  it.effect(
    "starts nothing while the graph has a problem, and only the graph that was reviewed",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        w.issue(1, { blockedBy: [2] });
        w.issue(2, { blockedBy: [1] });
        w.issue(3, { hiddenBlockers: 2 });
        w.issue(4, { state: DONE });
        w.issue(5, { blockedBy: [99] });
        w.issue(6, { blockedBy: [7] });
        w.issue(7);
        yield* w.serve(({ queues, view }) =>
          Effect.gen(function* () {
            const problems = (keys: ReadonlyArray<number>) =>
              queues.preview(w.request(keys)).pipe(Effect.map((preview) => preview.problems));
            expect(yield* problems([1, 2])).toEqual([{ kind: "cycle", ids: [id(1), id(2)] }]);
            expect(yield* problems([3])).toEqual([
              { kind: "hidden-prerequisites", id: id(3), count: 2 },
            ]);
            expect(yield* problems([4])).toEqual([{ kind: "closed", id: id(4) }]);
            expect(yield* problems([5])).toMatchObject([{ kind: "unreadable", id: id(99) }]);
            // The other half of the cycle need not be selected to be found.
            expect(yield* problems([1])).toEqual([{ kind: "cycle", ids: [id(1), id(2)] }]);
            expect((yield* Effect.flip(w.begin(queues, [1, 2]))).detail).toMatch(
              /cannot be queued/,
            );

            const { nodes } = yield* queues.preview(w.request([6]));
            expect(nodes).toMatchObject([
              { id: id(6), queued: true, waitsFor: [id(7)] },
              { id: id(7), queued: false, waiting: { reason: "issue-open" } },
            ]);
            expect(
              (yield* Effect.flip(w.begin(queues, [6], { fingerprint: "older" }))).detail,
            ).toMatch(/changed since/);

            const reviewed = yield* queues.preview(w.request([7]));
            w.issue(7, { blockedBy: [4] });
            expect(
              (yield* Effect.flip(w.begin(queues, [7], { fingerprint: reviewed.fingerprint })))
                .detail,
            ).toMatch(/changed since/);
            expect((yield* queues.preview(w.request([7]))).nodes[0]?.waitsFor).toEqual([id(4)]);
            expect(yield* view).toBeUndefined();

            // Dropping one link by hand resolves the cycle.
            yield* w.begin(queues, [], {
              issues: [{ key: "1", waitsFor: [] }, { key: "2" }],
            });
            yield* queues.sweep;
            expect(keysOf(w.launched)).toEqual([1]);
            expect(yield* problems([1])).toContainEqual({ kind: "already-queued", id: id(1) });
            expect((yield* view).tasks.map((task) => task.waitsFor)).toEqual([[], [id(1)]]);
          }),
        );
      }),
  );

  it.effect("launches each task once across crashes, restarts and repeated requests", () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.issue(1);
      const crashDuring = (point: "before" | "after") =>
        w.serve(({ queues }) =>
          Effect.gen(function* () {
            const reached = yield* Deferred.make<void>();
            w.hooks[point] = Deferred.succeed(reached, undefined).pipe(
              Effect.andThen(Effect.never),
            );
            const sweep = yield* Effect.forkChild(queues.sweep);
            yield* Deferred.await(reached);
            yield* Fiber.interrupt(sweep);
            w.hooks[point] = Effect.void;
          }),
        );
      const start = yield* w.serve(({ queues }) => w.begin(queues, [1]));
      yield* crashDuring("before");
      expect(w.launched).toHaveLength(0);
      expect(statusesOf(yield* w.serve(({ view }) => view))).toEqual({ 1: "starting" });
      yield* crashDuring("after");
      expect(w.launched).toHaveLength(1);
      yield* w.serve(({ queues, view, later }) =>
        Effect.gen(function* () {
          yield* queues.sweep;
          expect(yield* view).toMatchObject({ tasks: [{ status: "running", attempt: 1 }] });
          yield* queues.start(start);
          yield* later;
          yield* Effect.all([queues.sweep, queues.sweep], { concurrency: "unbounded" });
        }),
      );
      expect(w.launched).toHaveLength(1);
    }),
  );

  it.effect("stays paused through a restart, and gives back a start the pause caught halfway", () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.issue(1);
      w.issue(2);
      yield* w.serve(({ queues }) =>
        Effect.gen(function* () {
          yield* w.begin(queues, [1, 2], { maxRunning: 1 });
          const reached = yield* Deferred.make<void>();
          w.hooks.before = Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never));
          const sweep = yield* Effect.forkChild(queues.sweep);
          yield* Deferred.await(reached);
          yield* queues.act({ queueId, action: "pause" });
          yield* Fiber.interrupt(sweep);
          w.hooks.before = Effect.void;
        }),
      );
      yield* w.serve(({ queues, view, later }) =>
        Effect.gen(function* () {
          yield* queues.sweep;
          yield* later;
          const paused = yield* view;
          expect(paused.status).toBe("paused");
          expect(statusesOf(paused)).toEqual({ 1: "waiting", 2: "waiting" });
          expect(w.launched).toEqual([]);
          yield* queues.act({ queueId, action: "resume" });
          yield* queues.sweep;
          expect(keysOf(w.launched)).toEqual([1]);
        }),
      );
    }),
  );

  it.effect("cancels waiting, starting and running tasks, and keeps what they made", () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.issue(1);
      w.issue(2);
      w.issue(3, { blockedBy: [1] });
      yield* w.serve(({ queues, view, later }) =>
        Effect.gen(function* () {
          yield* w.begin(queues, [1, 2, 3], { maxRunning: 1 });
          yield* queues.sweep;
          w.setThread(1, { status: "completed" });
          // The second task is cancelled while its thread is being made.
          const reached = yield* Deferred.make<void>();
          const cancelled = yield* Deferred.make<void>();
          w.hooks.after = Deferred.succeed(reached, undefined).pipe(
            Effect.andThen(Deferred.await(cancelled)),
          );
          const sweep = yield* Effect.forkChild(later);
          yield* Deferred.await(reached);
          expect((yield* Effect.flip(queues.act({ queueId, action: "dismiss" }))).detail).toMatch(
            /Cancel this queue/,
          );
          yield* queues.act({ queueId, action: "cancel" });
          yield* Deferred.succeed(cancelled, undefined);
          yield* Fiber.join(sweep);
          const after = yield* view;
          expect(statusesOf(after)).toEqual({ 1: "finished", 2: "cancelled", 3: "cancelled" });
          expect(new Set(w.interrupted)).toEqual(new Set([w.launched[1]!.threadId]));
          expect(yield* w.fs.exists(after.tasks[1]!.worktreePath!)).toBe(true);
          expect((yield* Effect.flip(queues.act({ queueId, action: "resume" }))).detail).toMatch(
            /cancelled/,
          );
          // Its issues are free for another queue.
          expect((yield* queues.preview(w.request([2]))).problems).toEqual([]);
          yield* queues.act({ queueId, action: "dismiss" });
          expect(yield* view).toBeUndefined();
          expect(w.shells.size).toBe(2);
        }),
      );
    }),
  );

  it.effect("accepts the task's own pull request where the base is not the default branch", () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.merge("develop.txt", "develop");
      w.issue(1);
      w.issue(2, { blockedBy: [1] });
      yield* w.serve(({ queues, view, later }) =>
        Effect.gen(function* () {
          yield* w.begin(queues, [1, 2], { baseBranch: "develop" });
          yield* queues.sweep;
          const { branch } = (yield* view).tasks[0]!;
          const link = (headBranch: string) =>
            ({
              host: "github.com",
              repository: "acme/web",
              number: 21,
              url: "https://github.com/acme/web/pull/21",
              snapshot: { state: "merged", headBranch },
            }) as never;
          // GitHub links closing pull requests on the default branch only.
          w.issue(1, { state: DONE });
          w.pullRequests.set(21, yield* w.merge("one.txt", "develop"));
          w.setThread(1, { status: "completed", pullRequests: [link("someone-elses")] });
          yield* later;
          expect(waitsOf(yield* view, 2)).toEqual([[1, "no-merged-change"]]);
          w.setThread(1, { pullRequests: [link(branch!)] });
          yield* later;
          expect(keysOf(w.launched)).toEqual([1, 2]);
        }),
      );
    }),
  );

  it.effect("stays on the remote that was reviewed when another has a branch of that name", () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.issue(1, { state: DONE, changes: [w.merged(11, yield* w.merge("one"))] });
      w.issue(2, { blockedBy: [1] });
      // Upstream branched off before the change that only origin has.
      const upstream = w.path.join(w.path.dirname(w.remote), "upstream");
      yield* w.run(w.path.dirname(w.remote), "clone", "-q", w.remote, upstream);
      yield* w.run(upstream, "reset", "-q", "--hard", "HEAD~1");
      yield* w.run(w.clone, "remote", "add", "upstream", upstream);
      yield* w.serve(({ queues, view, later }) =>
        Effect.gen(function* () {
          const reviewed = yield* queues.preview(w.request([2], { baseBranch: "upstream/main" }));
          expect(reviewed.nodes.map((node) => node.waiting?.reason)).toEqual([
            undefined,
            "not-on-base",
          ]);
          const { baseBranch, fingerprint } = reviewed;
          const switched = yield* Effect.flip(w.begin(queues, [2], { baseBranch, fingerprint }));
          expect(switched.message).toContain("changed since you reviewed them");

          yield* w.begin(queues, [2], { baseBranch: "upstream/main" });
          yield* queues.sweep;
          expect(w.launched).toEqual([]);
          expect(waitsOf(yield* view, 2)).toEqual([[1, "not-on-base"]]);

          yield* w.run(upstream, "pull", "-q", "origin", "main");
          yield* later;
          expect(keysOf(w.launched)).toEqual([2]);
          expect((yield* view).tasks[0]!.baseCommit).toBe(
            yield* w.run(upstream, "rev-parse", "HEAD"),
          );
          expect(
            yield* w.run(
              w.clone,
              "config",
              `branch.${(yield* view).tasks[0]!.branch}.t3-merge-base-ref`,
            ),
          ).toBe("refs/remotes/upstream/main");
        }),
      );
    }),
  );

  it.effect("waits when GitHub cannot answer, and skips an issue closed before its turn", () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.issue(1);
      w.issue(2);
      w.issue(3, { blockedBy: [2] });
      yield* w.serve(({ queues, view, later }) =>
        Effect.gen(function* () {
          yield* w.begin(queues, [1, 2, 3], { maxRunning: 1 });
          yield* queues.sweep;
          w.setThread(1, { status: "completed" });
          w.issue(2, { state: DONE, changes: [w.merged(12, yield* w.merge("two.txt"))] });
          yield* later;
          const skipped = yield* view;
          expect(statusesOf(skipped)).toEqual({ 1: "finished", 2: "cancelled", 3: "waiting" });
          expect(skipped.tasks[1]!.error).toMatch(/closed before/);

          yield* w.fs.rename(w.remote, `${w.remote}-gone`);
          yield* later;
          expect((yield* view).error).toMatch(/main/);
          expect(keysOf(w.launched)).toEqual([1]);
          yield* w.fs.rename(`${w.remote}-gone`, w.remote);
          yield* later;
          expect((yield* view).error).toBeNull();
          expect(keysOf(w.launched)).toEqual([1, 3]);
        }),
      );
    }),
  );
});
