import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as Checks from "./CheckoutChecks.ts";

export const checkoutLayer = Layer.mergeAll(
  Sqlite.layerMemory,
  NodeCrypto.layer,
  VcsProcess.layer.pipe(Layer.provideMerge(NodeServices.layer)),
);
export const checkoutFixture = (createWorker = true) =>
  Effect.gen(function* () {
    const check = yield* Checks.make;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const vcs = yield* VcsProcess.VcsProcess;
    const parent = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "checkout-fixture-" }),
    );
    const workspaceRoot = path.join(parent, "shop");
    const worktreePath = path.join(parent, "private");
    const html = yield* fs.readFileString(
      path.resolve(
        import.meta.dirname,
        "../../../../../scripts/scenarios/fixtures/checkout/checkout.html",
      ),
    );
    const git = (...args: string[]) =>
      vcs.run({
        cwd: workspaceRoot,
        operation: "test.fixture",
        command: "git",
        args: [
          "-c",
          "core.hooksPath=/dev/null",
          "-c",
          "commit.gpgSign=false",
          "-c",
          "user.name=Fixture",
          "-c",
          "user.email=fixture@example.invalid",
          ...args,
        ],
      });
    yield* fs.makeDirectory(workspaceRoot);
    const mainFile = path.join(workspaceRoot, "checkout.html");
    const workerFile = path.join(worktreePath, "checkout.html");
    yield* fs.writeFileString(mainFile, html);
    yield* git("init", "-q", "--initial-branch=main");
    yield* git("add", "checkout.html");
    yield* git("commit", "-qm", "Fixture");
    const { baseSha } = yield* check.preflight(workspaceRoot);
    if (createWorker) yield* git("worktree", "add", "--detach", worktreePath, baseSha);
    const target = { workspaceRoot, worktreePath, baseSha, jobId: "test" };
    return { fs, path, git, target, mainFile, workerFile, html, check };
  });
