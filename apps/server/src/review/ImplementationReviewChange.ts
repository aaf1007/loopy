import {
  CheckpointRef,
  ImplementationReviewBlocker,
  type ImplementationReviewSnapshot,
} from "@t3tools/contracts";
import { unquoteGitPatchPath } from "@t3tools/shared/gitPatchPath";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";

import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import { parseTurnDiffFilesFromNumstat } from "../checkpointing/Diffs.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";

/** What one review may share: the task text and the patch together. */
export const MAX_REVIEW_BYTES = 256 * 1024;
export const MAX_REVIEW_FILES = 200;

/** The change cannot be reviewed whole, so none of it is. */
export class ReviewBlocked extends Schema.TaggedError<ReviewBlocked>()("ReviewBlocked", {
  blocker: ImplementationReviewBlocker,
}) {}

export interface ReviewChange {
  readonly snapshot: ImplementationReviewSnapshot;
  readonly patch: string;
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly additions: number;
    readonly deletions: number;
  }>;
  /** Where a finding may point: each path the patch names, with the new-side lines it shows. */
  readonly lines: ReadonlyMap<string, ReadonlyArray<readonly [start: number, end: number]>>;
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const GITLINK = /^(?:new file mode|deleted file mode|new mode|old mode|index \S+) 160000$/;
const LFS_POINTER = /^[-+ ]version https:\/\/git-lfs\.github\.com\/spec\/v\d+$/;

const patchPath = (line: string) => {
  const token = line.slice(4).replace(/\t$/, "");
  return token === "/dev/null" ? null : unquoteGitPatchPath(token).slice(2);
};

/** Reads hunks by their counts, so changed text that looks like a header stays text. */
export function readPatch(patch: string) {
  const lines = new Map<string, Array<readonly [number, number]>>();
  let gitlinks = false;
  let pointers = false;
  let path: string | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of patch.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith("\\")) continue;
      if (!line.startsWith("+")) oldLeft -= 1;
      if (!line.startsWith("-")) newLeft -= 1;
      if (LFS_POINTER.test(line)) pointers = true;
      continue;
    }
    const hunk = HUNK.exec(line);
    if (hunk !== null) {
      oldLeft = Number(hunk[1] ?? 1);
      newLeft = Number(hunk[3] ?? 1);
      const start = Number(hunk[2]);
      if (path !== null && newLeft > 0) lines.get(path)!.push([start, start + newLeft - 1]);
      continue;
    }
    if (line.startsWith("diff --git ")) path = null;
    else if (line.startsWith("--- ")) path = patchPath(line);
    else if (line.startsWith("+++ ")) {
      path = patchPath(line) ?? path;
      if (path !== null && !lines.has(path)) lines.set(path, []);
    } else if (GITLINK.test(line)) gitlinks = true;
  }
  return { lines, gitlinks, pointers };
}

/** Entries of `git status --porcelain=v2 -z`: their paths, and whether a submodule is dirty. */
function readStatus(status: string) {
  const paths: Array<string> = [];
  let dirtySubmodule = false;
  const records = status.split("\0");
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!;
    const kind = record[0];
    if (kind === "?") {
      paths.push(record.slice(2));
      continue;
    }
    if (kind !== "1" && kind !== "2" && kind !== "u") continue;
    const fields = record.split(" ");
    if (/^S.(?:M.|.U)$/.test(fields[2] ?? "")) dirtySubmodule = true;
    paths.push(fields.slice(kind === "1" ? 8 : kind === "2" ? 9 : 10).join(" "));
    // A rename's old path is its own record.
    if (kind === "2") paths.push(records[(index += 1)] ?? "");
  }
  return { paths: paths.filter((path) => path !== ""), dirtySubmodule };
}

const blocked = (blocker: ImplementationReviewBlocker) => new ReviewBlocked({ blocker });

export const makeCapture = Effect.gen(function* () {
  const checkpoints = yield* CheckpointStore.CheckpointStore;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;

  /**
   * Everything between the baseline and the folder as it is now: commits, staged and unstaged
   * edits, and new files Git does not ignore. The folder, its index and its branch stay as they
   * are. Fails with `ReviewBlocked` rather than return part of a change.
   */
  return Effect.fn("ImplementationReviewChange.capture")(
    function* (input: {
      readonly cwd: string;
      readonly baselineRef: CheckpointRef;
      /** Bytes shared besides the patch. */
      readonly otherBytes: number;
    }) {
      const { cwd, baselineRef } = input;
      if (!(yield* fileSystem.exists(cwd))) return yield* blocked("checkout_missing");
      if (!(yield* checkpoints.isGitRepository(cwd))) return yield* blocked("baseline_missing");
      if (!(yield* checkpoints.hasCheckpointRef({ cwd, checkpointRef: baselineRef }))) {
        return yield* blocked("baseline_missing");
      }

      const run = (args: ReadonlyArray<string>) =>
        git.execute({
          operation: "ImplementationReviewChange.capture",
          cwd,
          args,
          env: { GIT_OPTIONAL_LOCKS: "0" },
        });
      // A capture reads only the folder it is given, and a submodule only by its commit.
      const prefix = (yield* run(["rev-parse", "--show-prefix"])).stdout.replace(/\n$/, "");
      const status = readStatus(
        (yield* run([
          "-c",
          "core.fsmonitor=false",
          "status",
          "--porcelain=v2",
          "-z",
          "--untracked-files=normal",
          "--ignore-submodules=none",
        ])).stdout,
      );
      if (status.dirtySubmodule) return yield* blocked("submodules");
      if (status.paths.some((path) => !path.startsWith(prefix))) {
        return yield* blocked("changes_outside_folder");
      }

      const ref = CheckpointRef.make(`refs/t3/implementation-review/${yield* random.uuidV4()}`);
      yield* Effect.addFinalizer(() =>
        checkpoints
          .deleteCheckpointRefs({ cwd, checkpointRefs: [ref] })
          .pipe(Effect.ignore({ log: true })),
      );
      yield* checkpoints.captureCheckpoint({
        cwd,
        checkpointRef: ref,
        previousCheckpointRef: baselineRef,
      });
      const comparison = {
        cwd,
        fromCheckpointRef: baselineRef,
        toCheckpointRef: ref,
        ignoreWhitespace: false,
      };
      const maxPatchBytes = Math.max(0, MAX_REVIEW_BYTES - input.otherBytes);
      // Git cuts longer output without saying so; one more byte than allowed shows that it did.
      const patch = yield* checkpoints.diffCheckpoints({
        ...comparison,
        format: "patch",
        maxOutputBytes: maxPatchBytes + 1,
      });
      if (patch === "") return yield* blocked("no_changes");
      const encoded = new TextEncoder().encode(patch);
      if (encoded.byteLength > maxPatchBytes) return yield* blocked("too_large");
      const numstat = yield* checkpoints.diffCheckpoints({ ...comparison, format: "numstat" });
      const files = parseTurnDiffFilesFromNumstat(numstat);
      if (files.length > MAX_REVIEW_FILES) return yield* blocked("too_large");
      if (numstat.split("\0").some((record) => record.startsWith("-\t-\t"))) {
        return yield* blocked("binary_files");
      }
      const read = readPatch(patch);
      if (read.gitlinks) return yield* blocked("submodules");
      if (read.pointers) return yield* blocked("large_file_pointers");

      const lines = new Map<string, ReadonlyArray<readonly [number, number]>>(read.lines);
      // Renames and mode changes have no hunks to name them.
      for (const { path } of files) if (!lines.has(path)) lines.set(path, []);
      return {
        snapshot: {
          id: Hex.encode(yield* digest.digest(Digest.sha256, encoded)),
          files: files.length,
          additions: files.reduce((sum, file) => sum + file.additions, 0),
          deletions: files.reduce((sum, file) => sum + file.deletions, 0),
          bytes: encoded.byteLength,
        },
        patch,
        files: files.map(({ path, additions, deletions }) => ({ path, additions, deletions })),
        lines,
      } satisfies ReviewChange;
    },
    Effect.scoped,
    Effect.catchIf(
      (error) => error._tag !== "ReviewBlocked",
      (cause) =>
        Effect.logWarning("Could not capture a change for review", { cause }).pipe(
          Effect.andThen(blocked("snapshot_failed")),
        ),
    ),
  );
});
