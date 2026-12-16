// @effect-diagnostics nodeBuiltinImport:off - VS Code desktop reads immutable Git objects on its local extension host.
import { t } from "./strings";
import * as Schema from "effect/Schema";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { contains, type WorkspaceRoots } from "./openFile";

const run = NodeUtil.promisify(NodeChildProcess.execFile);
const limit = 2 * 1024 * 1024;
export type CheckpointRange = { ref: string; ordinal: number };
const unavailable =
  "The original Git checkpoints are unavailable. Loopy cannot show an exact comparison.";

async function git(cwd: string, args: string[]) {
  const { stdout } = await run("git", ["--no-replace-objects", "--no-optional-locks", ...args], {
    cwd,
    encoding: "buffer",
    maxBuffer: limit,
    timeout: 10000,
    windowsHide: true,
  });
  return stdout;
}

function decode(bytes: Buffer) {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

async function readBlob(cwd: string, mode: string, oid: string) {
  if (mode === "000000") return "";
  if (!/^100(644|755)$/.test(mode))
    throw snapshotError(t("Only regular text files can be compared."));
  const size = Number((await git(cwd, ["cat-file", "-s", oid])).toString());
  if (size > limit)
    throw snapshotError(t("This snapshot exceeds 2 MiB. No partial comparison was opened."));
  const data = await git(cwd, ["cat-file", "blob", oid]);
  if (data.length !== size) throw snapshotError(t(unavailable));
  if (data.includes(0)) throw snapshotError(t("Binary snapshots cannot be compared as text."));
  try {
    return decode(data);
  } catch {
    throw snapshotError(t("This snapshot is not valid UTF-8 text."));
  }
}

async function revisions(cwd: string, range: CheckpointRange) {
  const { ref, ordinal } = range;
  const prefix = ref.match(
    /^(refs\/t3\/orchestration-v2\/checkpoints\/[A-Za-z0-9_-]+\/ordinal\/)\d+$/,
  )?.[1];
  if (!prefix || !Number.isSafeInteger(ordinal) || ordinal < 1 || ref !== prefix + ordinal)
    throw snapshotError(t(unavailable));
  const from = prefix + (ordinal - 1);
  const refs = await git(cwd, ["rev-parse", from + "^{commit}", ref + "^{commit}"]);
  const [before, after] = decode(refs).trim().split("\n");
  if (!before || !after || ![before, after].every((r) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(r)))
    throw snapshotError(t(unavailable));
  // GitVcsDriver records a branch switch as a synthetic start whose second parent is the prior checkpoint.
  const start = (await git(cwd, ["rev-list", "-1", "--parents", after]))
    .toString()
    .trim()
    .split(" ")[2];
  if (start) {
    const parent = (await git(cwd, ["rev-list", "-1", "--parents", start]))
      .toString()
      .trim()
      .split(" ")[2];
    if (parent === before) return { before: start, after };
  }
  return { before, after };
}

export async function checkpointDiff(
  checkout: WorkspaceRoots,
  range: CheckpointRange,
  path: string,
) {
  try {
    const cwd = await NodeFSP.realpath(checkout.checkoutPath);
    const folders = await Promise.all(
      checkout.matchedFolderPaths.map((folder) => NodeFSP.realpath(folder)),
    );
    const root = await NodeFSP.realpath(
      decode(await git(cwd, ["rev-parse", "--show-toplevel"])).replace(/\r?\n$/, ""),
    );
    if (!contains(root, cwd)) return t(unavailable);
    const permitted = (file: string) => {
      const absolute = NodePath.resolve(root, file);
      return (
        file !== "" &&
        !NodePath.isAbsolute(file) &&
        !file.split("/").includes("..") &&
        contains(cwd, absolute) &&
        folders.some((folder) => contains(folder, absolute))
      );
    };
    if (!permitted(path)) return t("This checkpoint file is outside the selected workspace.");
    const { before, after } = await revisions(cwd, range);
    const records = decode(
      await git(root, [
        "diff",
        "--raw",
        "-z",
        "--no-abbrev",
        "--no-ext-diff",
        "--no-textconv",
        "--find-renames",
        before,
        after,
        "--",
      ]),
    ).split("\0");
    for (let i = 0; i < records.length - 1;) {
      const fields = records[i++]!.match(
        /^:(\d{6}) (\d{6}) ([a-f0-9]+) ([a-f0-9]+) ([AMDTCR])\d*$/,
      );
      if (!fields) return t(unavailable);
      const oldPath = records[i++]!;
      const newPath = fields[5] === "R" || fields[5] === "C" ? records[i++]! : oldPath;
      if (newPath !== path) continue;
      if (!permitted(oldPath)) return t("This file moved from outside the selected workspace.");
      const [left, right] = await Promise.all([
        readBlob(root, fields[1]!, fields[3]!),
        readBlob(root, fields[2]!, fields[4]!),
      ]);
      return {
        left,
        right,
        oldPath,
        newPath,
        added: fields[5] === "A",
        deleted: fields[5] === "D",
      };
    }
    return t(unavailable);
  } catch (error) {
    return isSnapshotError(error) ? error.message : t(unavailable);
  }
}

class SnapshotError extends Schema.TaggedError<SnapshotError, { readonly brand: unique symbol }>()(
  "SnapshotError",
  { message: Schema.String },
) {}
const isSnapshotError = Schema.is(SnapshotError);
const snapshotError = (message: string) => new SnapshotError({ message });
