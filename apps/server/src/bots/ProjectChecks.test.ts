import { assert, it } from "@effect/vitest";
import { ProjectCheck } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { checkoutFixture, checkoutLayer as layer } from "./checkout/CheckoutFixture.testkit.ts";
import * as Checks from "./ProjectChecks.ts";

const check: ProjectCheck = {
  path: "src/[cart]/price.ts",
  expectation: "contains",
  text: "price - discount",
};
const original = "export const due = price + discount;\n";
const fixed = "export const due = price - discount;\n";

const repo = Effect.gen(function* () {
  const fixture = yield* checkoutFixture(false);
  const { fs, path, git, target } = fixture;
  const file = path.join(target.workspaceRoot, check.path);
  const worker = path.join(target.worktreePath, check.path);
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, original);
  yield* git("add", "--all");
  yield* git("commit", "-qm", "Price");
  const checks = yield* Checks.make;
  const base = yield* checks.baseline(target.workspaceRoot, check);
  yield* git("worktree", "add", "--detach", target.worktreePath, base.baseSha);
  return { ...fixture, checks, base, file, worker, scope: { ...target, ...base, check } };
});

it.live("checks one committed source file and detects uncommitted repairs and regressions", () =>
  Effect.gen(function* () {
    const { fs, scope, file, worker, base, checks } = yield* repo;
    assert.strictEqual(base.before?.passed, false);
    assert.strictEqual((yield* checks.verify(scope)).revision, base.before?.revision);
    yield* fs.writeFileString(worker, fixed);
    const after = yield* checks.verify(scope);
    assert.isTrue(after.passed);
    assert.notEqual(after.revision, base.before?.revision);
    assert.isFalse(
      (yield* checks.verify({ ...scope, check: { ...check, expectation: "excludes" } })).passed,
    );
    yield* fs.writeFileString(worker, original);
    assert.isFalse((yield* checks.verify(scope)).passed);
    assert.strictEqual(yield* fs.readFileString(file), original);
  }).pipe(Effect.provide(layer)),
);

it.live(
  "rejects dirty, untracked, redirected, binary and over-limit inputs and a different checkout",
  () =>
    Effect.gen(function* () {
      const { fs, scope, file, worker, target, checks } = yield* repo;
      const fail = (effect: Effect.Effect<unknown, { code: string }>) =>
        Effect.match(effect, { onFailure: (e) => e.code, onSuccess: () => "unexpected success" });
      const baseline = checks.baseline(scope.workspaceRoot, check);
      yield* fs.writeFileString(file, fixed);
      assert.strictEqual(yield* fail(baseline), "invalid");
      yield* fs.writeFileString(file, original);
      yield* fs.writeFileString(file + ".tmp", original);
      assert.strictEqual(
        yield* fail(checks.baseline(scope.workspaceRoot, { ...check, path: check.path + ".tmp" })),
        "invalid",
      );
      for (const text of ["\0" + fixed, "x".repeat(512 * 1024 + 1), ""]) {
        yield* fs.writeFileString(worker, text);
        assert.strictEqual(yield* fail(checks.verify(scope)), "invalid");
      }
      yield* fs.remove(worker);
      yield* fs.symlink(file, worker);
      assert.strictEqual(yield* fail(checks.verify(scope)), "invalid");
      assert.strictEqual(
        yield* fail(checks.verify({ ...scope, worktreePath: scope.workspaceRoot })),
        "invalid",
      );
      assert.strictEqual(
        yield* fail(checks.verify({ ...scope, baseSha: target.baseSha })),
        "invalid",
      );
      assert.strictEqual((yield* checks.baseline(scope.workspaceRoot, null)).before, null);
    }).pipe(Effect.provide(layer)),
);

it("requires a relative literal file path and a nonempty expectation", () => {
  const valid = Schema.is(ProjectCheck);
  for (const path of [
    ".git/config",
    "../../secret",
    "dir/../x",
    "/etc/hosts",
    "C:\\temp.txt",
    "file\0",
    "name\n",
    "x:*",
    "./x",
    ".env",
    "dir//x",
  ]) {
    assert.isFalse(valid({ ...check, path }), path);
  }
  assert.isFalse(valid({ ...check, text: "  " }));
  assert.isTrue(valid({ ...check, path: "資料/My UI (2).tsx" }));
});
