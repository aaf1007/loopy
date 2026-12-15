// @effect-diagnostics nodeBuiltinImport:off - Exercise Git in an isolated local checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { expect, it } from "vite-plus/test";
import { checkpointDiff } from "./checkpointDiff";

const run = NodeUtil.promisify(NodeChildProcess.execFile);
const prefix = "refs/t3/orchestration-v2/checkpoints/test/ordinal/";
const turn = { ref: prefix + "1", ordinal: 1 };
async function fixture() {
  const path = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-turn-"));
  const git = async (...args: string[]) =>
    (
      await run(
        "git",
        [
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.invalid",
          "-c",
          "commit.gpgSign=false",
          ...args,
        ],
        { cwd: path },
      )
    ).stdout.trim();
  await git("init", "-q");
  const write = (file: string, text: string) => NodeFSP.writeFile(NodePath.join(path, file), text);
  const capture = async (...parents: string[]) => {
    await git("add", "-A");
    return git(
      "commit-tree",
      await git("write-tree"),
      ...parents.flatMap((p) => ["-p", p]),
      "-m",
      "checkpoint",
    );
  };
  const checkout = { checkoutPath: path, matchedFolderPaths: [path] };
  return {
    path,
    checkout,
    git,
    write,
    capture,
    [Symbol.asyncDispose]: () => NodeFSP.rm(path, { recursive: true, force: true }),
  };
}

it("reads only historical blobs, including additions, deletions and renames", async () => {
  await using repo = await fixture();
  const { git, write, path, checkout, capture } = repo;
  await write("a b.ts", "before\n");
  await write("gone", "removed");
  await write("old", "renamed");
  await git("update-ref", prefix + "0", await capture());
  await write("a b.ts", "after\n");
  await NodeFSP.rename(NodePath.join(path, "old"), NodePath.join(path, "new"));
  await NodeFSP.rm(NodePath.join(path, "gone"));
  await write("added", "addition");
  await git("update-ref", turn.ref, await capture());
  await write("a b.ts", "later edit");
  const compare = (file: string) => checkpointDiff(checkout, turn, file);
  expect(await compare("a b.ts")).toMatchObject({ left: "before\n", right: "after\n" });
  expect(await compare("added")).toMatchObject({ left: "", right: "addition", added: true });
  expect(await compare("gone")).toMatchObject({ left: "removed", right: "", deleted: true });
  expect(await compare("new")).toMatchObject({ left: "renamed", right: "renamed", oldPath: "old" });
  await git("update-ref", "-d", prefix + "0");
  expect(await compare("a b.ts")).toContain("unavailable");
});

it("uses the recorded landing point when a turn switches branches", async () => {
  await using repo = await fixture();
  const { git, write, checkout, capture } = repo;
  await write("a", "original");
  const before = await capture();
  await git("update-ref", prefix + "0", before);
  await write("a", "landed");
  const head = await capture();
  const start = await capture(head, before);
  await write("a", "edited");
  await git("update-ref", turn.ref, await capture(head, start));
  expect(await checkpointDiff(checkout, turn, "a")).toMatchObject({
    left: "landed",
    right: "edited",
  });
});

it("refuses binary, oversized, out-of-scope and non-checkpoint data", async () => {
  await using repo = await fixture();
  const { git, write, path, checkout, capture } = repo;
  await git("update-ref", prefix + "0", await capture());
  await write("binary", "\0data");
  await write("big", "x".repeat(2 * 1024 * 1024 + 1));
  await NodeFSP.mkdir(NodePath.join(path, "docs"));
  await git("update-ref", turn.ref, await capture());
  expect(await checkpointDiff(checkout, turn, "binary")).toContain("Binary");
  expect(await checkpointDiff(checkout, turn, "big")).toContain("2 MiB");
  expect(await checkpointDiff(checkout, { ...turn, ref: "HEAD" }, "big")).toContain("unavailable");
  expect(
    await checkpointDiff(
      { ...checkout, matchedFolderPaths: [NodePath.join(path, "docs")] },
      turn,
      "big",
    ),
  ).toContain("outside");
});
