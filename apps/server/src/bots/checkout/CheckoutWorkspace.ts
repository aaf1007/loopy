// @effect-diagnostics nodeBuiltinImport:off -- The repair must compare and write the same no-follow descriptor.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import { CheckoutRun } from "@t3tools/contracts";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { openMediaFile, readMediaFileHeader } from "../../assets/MediaFile.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import {
  CheckoutError,
  type CheckoutTarget,
  corrected,
  fixture,
  type Fixture,
  hash,
  originalRevision,
} from "./Checkout.ts";

const validJob = Schema.is(CheckoutRun.fields.jobId);
const validSha = Schema.is(CheckoutRun.fields.baseSha);
const fileName = "checkout.html";

export const readRegular = Effect.fn("Checkout.readRegular")(function* (
  filePath: string,
  limit: number,
) {
  const file = yield* openMediaFile(filePath);
  if (
    !file ||
    file.info.nlink !== 1n ||
    file.info.size <= 0n ||
    file.info.size > limit ||
    (file.info.mode & 0o111n) !== 0n
  ) {
    return yield* new CheckoutError({ code: "unsafe_workspace" });
  }
  const bytes = yield* readMediaFileHeader(filePath, file, Number(file.info.size) + 1);
  if (bytes.length !== Number(file.info.size)) return yield* new CheckoutError({ code: "stale" });
  return bytes;
}, Effect.scoped);

export const makeRepository = Effect.fn("Repository.make")(function* (maxOutputBytes = 16_384) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const vcs = yield* VcsProcess.VcsProcess;

  const git = Effect.fn("Checkout.git")(function* (cwd: string, ...args: ReadonlyArray<string>) {
    const result = yield* vcs.run({
      operation: "Checkout.inspect",
      command: "git",
      args: [
        "--no-pager",
        "--no-replace-objects",
        ...VcsProcess.WORKSPACE_GIT_HARDENED_CONFIG_ARGS,
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "gc.auto=0",
        "-c",
        "submodule.recurse=false",
        ...args,
      ],
      cwd,
      env: {
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: "",
        GIT_TERMINAL_PROMPT: "0",
      },
      maxOutputBytes,
      timeoutMs: 5_000,
    });
    if (result.stdoutTruncated || result.stdoutInvalidUtf8)
      return yield* new CheckoutError({ code: "unsafe_workspace" });
    return result.stdout;
  });

  const directory = Effect.fn("Checkout.directory")(function* (location: string) {
    if (
      !path.isAbsolute(location) ||
      isNetworkPath(location) ||
      /[\r\n]/.test(location) ||
      (yield* fs.realPath(location)) !== location
    ) {
      return yield* new CheckoutError({ code: "unsafe_workspace" });
    }
    const info = yield* fs.lstat(location);
    if (info.type !== "Directory" || info.ino._tag !== "Some")
      return yield* new CheckoutError({ code: "unsafe_workspace" });
    return `${location}\0${info.dev}\0${info.ino.value}`;
  });

  const locate = Effect.fn("Repository.locate")(function* (
    workspaceRoot: string,
    target?: CheckoutTarget,
  ) {
    const root = yield* directory(workspaceRoot);
    const common = path.join(workspaceRoot, ".git");
    yield* directory(common);
    const cwd = target ? target.worktreePath : workspaceRoot;
    const worktree = yield* directory(cwd);
    let gitDir = common;
    if (target) {
      if (cwd === workspaceRoot || !validJob(target.jobId) || !validSha(target.baseSha))
        return yield* new CheckoutError({ code: "unsafe_workspace" });
      const marker = path.join(cwd, ".git");
      const link = Buffer.from(yield* readRegular(marker, 4096)).toString();
      gitDir = link.slice("gitdir: ".length).trimEnd();
      if (!link.startsWith("gitdir: ") || path.dirname(gitDir) !== path.join(common, "worktrees"))
        return yield* new CheckoutError({ code: "unsafe_workspace" });
      yield* directory(gitDir);
      const backlink = Buffer.from(yield* readRegular(path.join(gitDir, "gitdir"), 4096))
        .toString()
        .trimEnd();
      if (backlink !== marker) return yield* new CheckoutError({ code: "unsafe_workspace" });
    }

    const [top, admin, shared, baseSha] = (yield* git(
      cwd,
      "rev-parse",
      "--path-format=absolute",
      "--show-toplevel",
      "--git-dir",
      "--git-common-dir",
      "HEAD",
    )).split("\n");
    if (top !== cwd || admin !== gitDir || shared !== common || !baseSha || !validSha(baseSha))
      return yield* new CheckoutError({ code: "unsafe_workspace" });
    return { root, cwd, worktree, gitDir, baseSha };
  });
  return { git, directory, locate };
});

export const makeWorkspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { git, directory, locate } = yield* makeRepository();
  const inspect = Effect.fn("Checkout.inspect")(
    function* (workspaceRoot: string, target?: CheckoutTarget) {
      const { root, cwd, worktree, gitDir, baseSha } = yield* locate(workspaceRoot, target);
      // The entire reviewed project is one regular file. Include ignored and untracked entries without invoking Git clean filters.
      const names = yield* fs.readDirectory(cwd);
      if (names.length !== 2 || !names.includes(fileName) || !names.includes(".git"))
        return yield* new CheckoutError({ code: "fixture_changed" });
      if (
        target &&
        (baseSha !== target.baseSha ||
          (yield* git(workspaceRoot, "symbolic-ref", "--short", "HEAD")).trim() !== "main" ||
          (yield* git(workspaceRoot, "rev-parse", "--verify", "HEAD")).trim() !== baseSha)
      ) {
        return yield* new CheckoutError({ code: "base_changed" });
      }
      const tree = yield* git(cwd, "ls-tree", "-z", baseSha);
      const blob = /^100644 blob ([0-9a-f]+)\tcheckout\.html\0$/.exec(tree)?.[1];
      if (
        !blob ||
        (yield* git(cwd, "ls-files", "--stage", "-z")) !== `100644 ${blob} 0\t${fileName}\0` ||
        hash(yield* git(cwd, "cat-file", "blob", blob)) !== originalRevision
      ) {
        return yield* new CheckoutError({ code: "fixture_changed" });
      }

      const filePath = path.join(cwd, fileName);
      const source = fixture(Buffer.from(yield* readRegular(filePath, 16_384)).toString());
      if (!source || (!target && source.revision !== originalRevision))
        return yield* new CheckoutError({ code: "fixture_changed" });
      return {
        ...source,
        filePath,
        worktreeId: hash([root, worktree, gitDir].join("\0")),
        baseSha,
      };
    },
    Effect.mapError(CheckoutError.wrap("unsafe_workspace")),
  );

  const preflight = Effect.fn("Checkout.preflight")(
    function* (root: string) {
      const source = yield* inspect(root);
      if ((yield* git(root, "symbolic-ref", "--short", "HEAD")).trim() !== "main")
        return yield* new CheckoutError({ code: "base_changed" });
      return source;
    },
    Effect.mapError(CheckoutError.wrap("unsafe_workspace")),
  );
  const prepare = Effect.fn("Checkout.prepare")(
    function* (target: CheckoutTarget) {
      const source = yield* preflight(target.workspaceRoot);
      if (
        source.baseSha !== target.baseSha ||
        !validJob(target.jobId) ||
        (yield* fs.exists(target.worktreePath))
      )
        return yield* new CheckoutError({ code: "unsafe_workspace" });
      yield* directory(path.dirname(target.worktreePath));
      // Materialize only the approved bytes. Checkout and filters must not run project code.
      yield* git(
        target.workspaceRoot,
        "worktree",
        "add",
        "--no-checkout",
        "--quiet",
        "-b",
        "loopy/checkout-" + target.jobId,
        target.worktreePath,
        target.baseSha,
      );
      yield* directory(target.worktreePath);
      yield* git(target.worktreePath, "read-tree", target.baseSha);
      yield* fs.writeFileString(path.join(target.worktreePath, fileName), source.html, {
        flag: "wx",
      });
      const worker = yield* inspect(target.workspaceRoot, target);
      if (worker.revision !== originalRevision)
        return yield* new CheckoutError({ code: "fixture_changed" });
    },
    Effect.mapError(CheckoutError.wrap("unsafe_workspace")),
  );
  return { inspect, prepare, preflight };
});

export const replaceCondition = Effect.fn("Checkout.replaceCondition")(
  (source: Fixture & { readonly filePath: string }) =>
    Effect.tryPromise({
      try: async () => {
        const file = await NodeFSP.open(
          source.filePath,
          NodeFS.constants.O_RDWR | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
        );
        try {
          const info = await file.stat();
          if (
            !info.isFile() ||
            info.nlink !== 1 ||
            info.size !== Buffer.byteLength(source.html) ||
            (await NodeFSP.realpath(source.filePath)) !== source.filePath ||
            (await file.readFile("utf8")) !== source.html
          ) {
            throw new CheckoutError({ code: "stale" });
          }
          const next = source.html.replace(source.condition, corrected);
          const { bytesWritten } = await file.write(next, 0, "utf8");
          if (bytesWritten !== Buffer.byteLength(next)) throw new CheckoutError({ code: "stale" });
        } finally {
          await file.close();
        }
      },
      catch: CheckoutError.wrap("unsafe_workspace"),
    }),
);
