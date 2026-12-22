import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { CheckpointRef } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import {
  makeCapture,
  MAX_REVIEW_BYTES,
  MAX_REVIEW_FILES,
  readPatch,
} from "./ImplementationReviewChange.ts";

const layerPlatform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const layerProcess = VcsProcess.layer.pipe(Layer.provide(layerPlatform));
const layerTest = CheckpointStore.layer.pipe(
  Layer.provideMerge(VcsDriverRegistry.layer),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provideMerge(layerProcess),
  Layer.provideMerge(ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-review-" })),
  Layer.provideMerge(layerPlatform),
);

const baselineRef = CheckpointRef.make("refs/t3/test/baseline");

const makeRepository = Effect.fn("test.makeRepository")(function* (name = "repo") {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const vcs = yield* VcsProcess.VcsProcess;
  const checkpoints = yield* CheckpointStore.CheckpointStore;
  const root = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "t3-review-repo-" }), name);
  yield* fs.makeDirectory(root, { recursive: true });
  const git = (...args: ReadonlyArray<string>) =>
    vcs
      .run({ operation: "test.git", command: "git", cwd: root, args, timeoutMs: 20_000 })
      .pipe(Effect.map((result) => result.stdout));
  const write = Effect.fnUntraced(function* (file: string, text: string | Uint8Array) {
    const target = path.join(root, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* typeof text === "string" ? fs.writeFileString(target, text) : fs.writeFile(target, text);
  });
  yield* git("init", "-b", "main");
  yield* git("config", "user.email", "test@example.com");
  yield* git("config", "user.name", "Test");
  yield* git("config", "commit.gpgsign", "false");
  yield* write("src/a.ts", "one\ntwo\nthree\n");
  yield* write(".gitignore", ".env\n");
  yield* git("add", "-A");
  yield* git("commit", "-m", "base");
  const capture = yield* makeCapture;
  return {
    root,
    git,
    write,
    baseline: (cwd = root) => checkpoints.captureCheckpoint({ cwd, checkpointRef: baselineRef }),
    capture: (cwd = root, otherBytes = 0) => capture({ cwd, baselineRef, otherBytes }),
    /** Everything a review must leave alone. */
    state: Effect.all({
      status: git("status", "--porcelain=v2", "--branch", "-z"),
      index: git("ls-files", "--stage"),
      refs: git("for-each-ref"),
    }),
  };
});

it.layer(layerTest, { excludeTestServices: true })("implementation review change", (it) => {
  it.effect("holds commits, staged, unstaged and new files, and leaves the checkout alone", () =>
    Effect.gen(function* () {
      const repo = yield* makeRepository();
      yield* repo.write("notes.txt", "there before the task\n");
      yield* repo.baseline();
      yield* repo.write("src/committed.ts", "committed\n");
      yield* repo.git("add", "src/committed.ts");
      yield* repo.git("commit", "-m", "part one");
      yield* repo.write("src/staged.ts", "staged\n");
      yield* repo.git("add", "src/staged.ts");
      yield* repo.write("src/a.ts", "one\nTWO\nthree\n");
      yield* repo.write("src/untracked.ts", "untracked\n");
      yield* repo.write(".env", "TOKEN=hidden\n");
      const before = yield* repo.state;

      const change = yield* repo.capture();

      assert.deepEqual(yield* repo.state, before);
      assert.deepEqual(
        change.files.map((file) => file.path),
        ["src/a.ts", "src/committed.ts", "src/staged.ts", "src/untracked.ts"],
      );
      assert.include(change.patch, "+TWO");
      assert.include(change.patch, "+untracked");
      assert.notInclude(change.patch, "hidden");
      assert.notInclude(change.patch, "there before the task");
      assert.deepInclude(change.snapshot, { files: 4, additions: 4, deletions: 1 });
      assert.deepEqual(change.lines.get("src/a.ts"), [[1, 3]]);
    }),
  );

  it.effect("gives the same change the same id and any edit another one", () =>
    Effect.gen(function* () {
      const repo = yield* makeRepository();
      yield* repo.baseline();
      yield* repo.write("src/a.ts", "one\n  two\nthree\n");
      // Indentation alone is a change; a diff that ignored it would be empty here.
      const first = yield* repo.capture();
      assert.equal((yield* repo.capture()).snapshot.id, first.snapshot.id);
      yield* repo.git("add", "-A");
      yield* repo.git("commit", "-m", "same content");
      assert.equal((yield* repo.capture()).snapshot.id, first.snapshot.id);
      yield* repo.write("src/a.ts", "one\n   two\nthree\n");
      assert.notEqual((yield* repo.capture()).snapshot.id, first.snapshot.id);
    }),
  );

  const blockers = {
    baseline_missing: () => Effect.void,
    no_changes: (repo) => repo.baseline(),
    too_large: (repo) =>
      repo
        .baseline()
        .pipe(Effect.andThen(repo.write("big.txt", "0123456789\n".repeat(MAX_REVIEW_BYTES / 10)))),
    binary_files: (repo) =>
      repo
        .baseline()
        .pipe(
          Effect.andThen(repo.write("src/a.ts", "text\n")),
          Effect.andThen(repo.write("logo.png", new Uint8Array([0, 1, 2, 0, 255]))),
        ),
    large_file_pointers: (repo) =>
      repo
        .baseline()
        .pipe(
          Effect.andThen(
            repo.write(
              "model.bin",
              `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize 9\n`,
            ),
          ),
        ),
  } satisfies Record<
    string,
    (repo: Effect.Success<ReturnType<typeof makeRepository>>) => Effect.Effect<unknown, unknown>
  >;
  it.effect.each(Object.entries(blockers))(
    "refuses the whole change for %s",
    ([blocker, arrange]) =>
      Effect.gen(function* () {
        const repo = yield* makeRepository();
        yield* arrange(repo);
        const error = yield* Effect.flip(repo.capture());
        assert.equal(error.blocker, blocker);
        assert.notInclude(yield* repo.git("for-each-ref"), "implementation-review");
      }),
  );

  it.effect("counts the task text and the number of files against the limit", () =>
    Effect.gen(function* () {
      const repo = yield* makeRepository();
      yield* repo.baseline();
      yield* repo.write("src/a.ts", "changed\n");
      const { snapshot } = yield* repo.capture();
      const room = MAX_REVIEW_BYTES - snapshot.bytes;
      assert.equal((yield* repo.capture(repo.root, room)).snapshot.id, snapshot.id);
      assert.equal((yield* Effect.flip(repo.capture(repo.root, room + 1))).blocker, "too_large");
      yield* Effect.forEach(
        Array.from({ length: MAX_REVIEW_FILES }, (_, at) => at),
        (at) => repo.write(`many/${at}.txt`, "x\n"),
      );
      assert.equal((yield* Effect.flip(repo.capture())).blocker, "too_large");
    }),
  );

  it.effect("refuses a folder that is gone, and edits outside the folder it can read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const repo = yield* makeRepository();
      const nested = `${repo.root}/src`;
      yield* repo.baseline(nested);
      yield* repo.write("src/a.ts", "changed\n");
      assert.equal((yield* repo.capture(nested)).files.length, 1);
      yield* repo.write("elsewhere.txt", "not in src\n");
      assert.equal((yield* Effect.flip(repo.capture(nested))).blocker, "changes_outside_folder");
      yield* fs.remove(repo.root, { recursive: true });
      assert.equal((yield* Effect.flip(repo.capture())).blocker, "checkout_missing");
    }),
  );

  it.effect("refuses submodule edits it could only name by commit", () =>
    Effect.gen(function* () {
      const library = yield* makeRepository("library");
      const repo = yield* makeRepository();
      yield* repo.git("-c", "protocol.file.allow=always", "submodule", "add", library.root, "lib");
      yield* repo.git("commit", "-m", "add library");
      yield* repo.baseline();
      yield* repo.write("src/a.ts", "changed\n");
      assert.equal((yield* repo.capture()).files.length, 1);
      yield* repo.write("lib/src/a.ts", "edited in the submodule\n");
      assert.equal((yield* Effect.flip(repo.capture())).blocker, "submodules");
    }),
  );
});

describe("readPatch", () => {
  it("reads new-side lines and is not fooled by text that looks like a header", () => {
    const patch = [
      'diff --git "a/sp ace.ts" "b/sp ace.ts"',
      "index 1..2 100644",
      "--- a/sp ace.ts\t",
      "+++ b/sp ace.ts\t",
      "@@ -1,2 +1,3 @@",
      " keep",
      "--- a/fake.ts",
      "+++ b/fake.ts",
      "+index 0..1 160000",
      "@@ -10 +11,2 @@ heading",
      " ten",
      "+eleven",
      "\\ No newline at end of file",
      "diff --git a/gone.ts b/gone.ts",
      "deleted file mode 100644",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-gone",
      "",
    ].join("\n");
    const read = readPatch(patch);
    assert.deepEqual(
      [...read.lines],
      [
        [
          "sp ace.ts",
          [
            [1, 3],
            [11, 12],
          ],
        ],
        ["gone.ts", []],
      ],
    );
    assert.isFalse(read.gitlinks);
  });
});
