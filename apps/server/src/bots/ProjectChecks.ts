import { BotError, ProjectCheck, type ProjectObservation } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { hash, type CheckoutTarget } from "./checkout/Checkout.ts";
import { makeRepository, readRegular } from "./checkout/CheckoutWorkspace.ts";

const limit = 512 * 1024;
const validCheck = Schema.is(ProjectCheck);
const invalid = () =>
  new BotError({
    code: "invalid",
    message: "Check the repository and the selected file against the starting commit.",
  });

export const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const { locate, git } = yield* makeRepository(limit);
  const observe = Effect.fn("ProjectChecks.observe")(function* (
    cwd: string,
    check: ProjectCheck,
  ): Effect.fn.Return<ProjectObservation, BotError> {
    if (!validCheck(check)) return yield* invalid();
    const bytes = yield* readRegular(path.join(cwd, check.path), limit).pipe(
      Effect.mapError(invalid),
    );
    const text = yield* Effect.try({
      try: () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
      catch: invalid,
    });
    if (text.includes("\0")) return yield* invalid();
    return {
      revision: hash(bytes),
      passed: text.includes(check.text) === (check.expectation === "contains"),
      checkedAt: DateTime.formatIso(yield* DateTime.now),
    };
  });
  const baseline = Effect.fn("ProjectChecks.baseline")(function* (
    workspaceRoot: string,
    check: ProjectCheck | null,
  ) {
    const { baseSha, root } = yield* locate(workspaceRoot);
    const identity = hash(root);
    if (!check) return { baseSha, identity, before: null };
    if (!validCheck(check)) return yield* invalid();
    const tree = yield* git(
      workspaceRoot,
      "--literal-pathspecs",
      "ls-tree",
      "-z",
      baseSha,
      "--",
      check.path,
    );
    const blob = /^100644 blob ([0-9a-f]+)\t/.exec(tree)?.[1];
    if (!blob || tree !== `100644 blob ${blob}\t${check.path}\0`) return yield* invalid();
    const before = yield* observe(workspaceRoot, check);
    if (hash(yield* git(workspaceRoot, "cat-file", "blob", blob)) !== before.revision)
      return yield* invalid();
    return { baseSha, identity, before };
  }, Effect.mapError(invalid));
  const verify = Effect.fn("ProjectChecks.verify")(function* (
    target: CheckoutTarget & { identity: string; check: ProjectCheck },
  ) {
    const { baseSha, root, cwd } = yield* locate(target.workspaceRoot, target);
    if (hash(root) !== target.identity || baseSha !== target.baseSha) return yield* invalid();
    return yield* observe(cwd, target.check);
  }, Effect.mapError(invalid));
  return { baseline, verify };
});
