import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { makeCheckoutTurns } from "./checkoutTurns.ts";

const thread = (name: string) => {
  const id = ThreadId.make(name);
  return { id, lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null } };
};

it.layer(NodeServices.layer)("checkout turns", (it) => {
  it.effect(
    "reserves physical Git checkouts across nested paths, aliases and multi-folder workspaces",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const reserve = makeCheckoutTurns(fs, path);
        const base = yield* fs.makeTempDirectoryScoped();
        const root = path.join(base, "repo");
        const nested = path.join(root, "src");
        const linked = path.join(root, "linked");
        yield* fs.makeDirectory(path.join(root, ".git"), { recursive: true });
        yield* fs.makeDirectory(nested);
        yield* fs.makeDirectory(linked);
        yield* fs.writeFileString(path.join(linked, ".git"), "gitdir: ../.git/worktrees/linked");
        const first = thread("first");
        const second = thread("second");
        assert.isNotNull(yield* reserve(first, { cwd: nested }));
        assert.isNotNull(yield* reserve(first, { cwd: root }));
        assert.isNull(yield* reserve(second, { cwd: root }));
        if (path.sep === "/") {
          const alias = path.join(base, "alias");
          yield* fs.symlink(root, alias);
          assert.isNull(yield* reserve(second, { cwd: alias }));
        }
        assert.isNull(
          yield* reserve(second, {
            cwd: base,
            workspace: {
              folders: [{ name: "repository", path: root, isGitRepository: true }],
              extraRoots: [root],
            },
          }),
        );
        assert.isNotNull(yield* reserve(second, { cwd: linked }));
        assert.isNotNull(yield* reserve(first, { cwd: base }));
        assert.isNotNull(yield* reserve(second, { cwd: base }));
      }),
  );

  it.effect(
    "allows side chats and shared delegates, excludes independent forks and releases a canceled start",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const reserve = makeCheckoutTurns(fs, path);
        const cwd = yield* fs.makeTempDirectoryScoped();
        yield* fs.makeDirectory(path.join(cwd, ".git"));
        const parent = thread("parent");
        const child = (relationshipToParent: "fork" | "subagent") => ({
          id: ThreadId.make(relationshipToParent),
          lineage: { rootThreadId: parent.id, parentThreadId: parent.id, relationshipToParent },
        });
        const canceled = yield* Effect.gen(function* () {
          assert.isNotNull(yield* reserve(parent, { cwd }));
          assert.isNotNull(yield* reserve(child("subagent"), { cwd }));
          const fork = child("fork");
          assert.isNull(yield* reserve(fork, { cwd }));
          assert.isNotNull(
            yield* reserve(
              { id: ThreadId.make("side"), lineage: { ...fork.lineage, sideChat: true } },
              { cwd },
            ),
          );
          const delegate = child("subagent");
          const grandchild = (parentThreadId: ThreadId) => ({
            id: ThreadId.make("grandchild"),
            lineage: { ...delegate.lineage, parentThreadId },
          });
          assert.isNull(yield* reserve(grandchild(fork.id), { cwd }));
          assert.isNotNull(yield* reserve(grandchild(delegate.id), { cwd }));
          return yield* Effect.interrupt;
        }).pipe(Effect.scoped, Effect.exit);
        assert.isTrue(Exit.isFailure(canceled) && Cause.hasInterruptsOnly(canceled.cause));
        assert.isNotNull(yield* reserve(thread("next"), { cwd }));
      }),
  );
});
