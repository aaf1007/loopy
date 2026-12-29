import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { CheckoutError, corrected, original } from "./Checkout.ts";
import * as Checks from "./CheckoutChecks.ts";
import { checkoutFixture, checkoutLayer as layer } from "./CheckoutFixture.testkit.ts";
const sample = checkoutFixture();
it.live(
  "observes the same checkout in Chromium before and after, rejects stale passes and repairs a regression",
  () =>
    Effect.gen(function* () {
      const { fs, path, git, target, mainFile, workerFile, html, check } = yield* sample;
      const unrelated = path.join(target.workspaceRoot, "notes.txt");
      yield* fs.writeFileString(unrelated, "unsaved decisions");
      yield* fs.writeFileString(mainFile, html + "<!-- dirty -->");
      const before = yield* check.baseline(target);
      assert.deepEqual(
        before.observations.map((row) => row.totalCents),
        [5499, 5500, 5001],
      );
      assert.strictEqual(before.exitCode, 1);
      assert.strictEqual(
        (yield* check
          .repair(target, before.id, Effect.fail(new CheckoutError({ code: "stale" })))
          .pipe(Effect.flip)).code,
        "stale",
      );
      assert.strictEqual(yield* fs.readFileString(workerFile), html);
      let grants = 0;
      const revoked = Effect.suspend(() =>
        ++grants === 1 ? Effect.void : Effect.fail(new CheckoutError({ code: "stale" })),
      );
      yield* check.repair(target, before.id, revoked).pipe(Effect.flip);
      assert.strictEqual(grants, 2);
      assert.strictEqual(yield* fs.readFileString(workerFile), html);
      yield* check.repair(target, before.id, Effect.void);
      const after = yield* check.rerun(target, before.id);
      assert.strictEqual(after.exitCode, 0);
      assert.deepEqual(
        after.observations.map((row) => row.totalCents),
        [5499, 5000, 5001],
      );
      assert.strictEqual(before.checkId, after.checkId);
      assert.strictEqual(before.worktreeId, after.worktreeId);
      assert.isTrue(Checks.comparable({ baseline: before, after }));
      assert.isFalse(Checks.comparable({ baseline: after, after }));
      for (const changed of [
        { jobId: "other" },
        { checkId: "a".repeat(64) },
        { passed: 0 },
        { finishedAt: "no timestamp" },
        { worktreeId: "f".repeat(64) },
        { baseSha: "c".repeat(40) },
        { baselineId: null },
        { viewport: { ...after.viewport, width: 1024 } },
        { observations: after.observations.slice(0, 2) },
        {
          observations: after.observations.map((row) => ({
            ...row,
            expectedTotalCents: row.totalCents + 1,
          })),
        },
        { observations: [] },
        { id: before.id },
        { browserVersion: "0.0" },
        { finishedAt: "1970-01-01T00:00:00.000Z" },
      ]) {
        assert.isFalse(Checks.comparable({ baseline: before, after: { ...after, ...changed } }));
      }
      const reopened = yield* Checks.make;
      assert.strictEqual((yield* reopened.review(target, after.id)).validity, "verified");
      const red = yield* reopened.capture(target, after.id, "baseline", 5000);
      const green = yield* reopened.capture(target, after.id, "after", 5000);
      assert.isTrue(red.length > 1000 && green.length > 1000);
      assert.notDeepEqual(red, green);
      assert.equal((yield* reopened.baseline(target).pipe(Effect.flip)).code, "not_reproduced");
      yield* fs.writeFileString(workerFile, html.replace(original, "subtotalCents >= 5100"));
      assert.strictEqual((yield* reopened.review(target, after.id)).validity, "stale");
      const worse = yield* reopened.rerun(target, before.id);
      assert.strictEqual(worse.failed, 2);
      assert.strictEqual((yield* reopened.review(target, worse.id)).validity, "failed");
      yield* reopened.repair(target, before.id, Effect.void);
      assert.strictEqual(yield* fs.readFileString(workerFile), html.replace(original, corrected));
      assert.strictEqual((yield* reopened.review(target, after.id)).validity, "stale");
      const fixed = yield* reopened.rerun(target, before.id);
      assert.strictEqual((yield* reopened.review(target, fixed.id)).validity, "verified");
      const sql = yield* SqlClient.SqlClient;
      const shifted = {
        ...fixed,
        observations: fixed.observations.map((row, index) => ({
          ...row,
          captureId: fixed.observations[(index + 1) % fixed.observations.length]!.captureId,
        })),
      };
      yield* sql`UPDATE checkout_runs SET payload=${JSON.stringify(shifted)} WHERE id=${fixed.id}`;
      assert.strictEqual((yield* reopened.review(target, fixed.id)).validity, "unavailable");
      const missing = yield* reopened.rerun(target, before.id);
      yield* sql`DELETE FROM checkout_captures WHERE run_id=${missing.id}`;
      assert.strictEqual((yield* reopened.review(target, missing.id)).validity, "unavailable");
      const extra = path.join(target.worktreePath, "extra.js");
      yield* fs.writeFileString(extra, "test");
      assert.strictEqual(
        (yield* reopened.rerun(target, before.id).pipe(Effect.flip)).code,
        "fixture_changed",
      );
      yield* fs.remove(extra);
      assert.strictEqual(yield* fs.readFileString(mainFile), html + "<!-- dirty -->");
      assert.strictEqual(yield* fs.readFileString(unrelated), "unsaved decisions");
      yield* git("commit", "--allow-empty", "-qm", "Advance fixture base");
      assert.strictEqual(
        (yield* reopened.rerun(target, before.id).pipe(Effect.flip)).code,
        "base_changed",
      );
    }).pipe(Effect.provide(layer)),
);

it.live(
  "rejects a shared checkout, changed markup, fake evidence and a file link before any repair",
  () =>
    Effect.gen(function* () {
      const { fs, target, mainFile, workerFile, html, check } = yield* sample;
      assert.strictEqual(
        (yield* check.baseline({ ...target, worktreePath: target.workspaceRoot }).pipe(Effect.flip))
          .code,
        "unsafe_workspace",
      );
      yield* fs.writeFileString(workerFile, html + "changed");
      assert.strictEqual((yield* check.baseline(target).pipe(Effect.flip)).code, "fixture_changed");
      assert.strictEqual((yield* check.review(target, "agent-says-it-passed")).validity, "stale");
      yield* fs.remove(workerFile);
      yield* fs.symlink(mainFile, workerFile);
      assert.strictEqual(
        (yield* check.baseline(target).pipe(Effect.flip)).code,
        "unsafe_workspace",
      );
      assert.strictEqual(yield* fs.readFileString(mainFile), html);
    }).pipe(Effect.provide(layer)),
);

it.live("stops before the next worktree write when the agreement is revoked", () =>
  Effect.gen(function* () {
    const { target, check, fs, path, mainFile, html } = yield* checkoutFixture(false);
    const job = { ...target, jobId: "3b8eacec-329a-4376-96e9-aeaf6e063f8b" };
    let seen = 0;
    const authorize = Effect.suspend(() =>
      ++seen < 3 ? Effect.void : Effect.fail(new CheckoutError({ code: "stale" })),
    );
    const error = yield* check.prepare(job, authorize).pipe(Effect.flip);
    assert.strictEqual(error.code, "stale");
    assert.strictEqual(seen, 3);
    assert.isTrue(yield* fs.exists(path.join(job.worktreePath, ".git")));
    assert.isFalse(yield* fs.exists(path.join(job.worktreePath, "checkout.html")));
    assert.strictEqual(yield* fs.readFileString(mainFile), html);
  }).pipe(Effect.provide(layer)),
);

it.live(
  "refuses unattended preparation when the sample has repository overrides or redirected metadata",
  () =>
    Effect.gen(function* () {
      const { fs, git, path, target, check } = yield* checkoutFixture(false);
      if (path.sep !== "/" || !(yield* fs.exists("/usr/bin/git"))) return;
      const inspect = check.preparationSetup(target.workspaceRoot);
      const first = yield* inspect;
      assert.strictEqual(first.baseSha, target.baseSha);
      const config = path.join(target.workspaceRoot, ".git", "config");
      yield* git("config", "--local", "branch.loopy/8951402a.t3-merge-base", "main");
      assert.strictEqual((yield* inspect).identity, first.identity);
      const clean = yield* fs.readFileString(config);
      for (const key of [
        "branch.loopy/8951402a.t3-merge-base",
        "branch.loopy/8951402a.merge",
        "remote.origin.url",
        "filter.fixture.clean",
        "include.path",
        "core.hooksPath",
        "credential.helper",
      ]) {
        yield* git("config", "--local", key, "unused");
        assert.strictEqual((yield* inspect.pipe(Effect.flip)).code, "unsafe_workspace", key);
        yield* fs.writeFileString(config, clean);
      }
      const links = path.join(target.workspaceRoot, ".git", "worktrees");
      yield* fs.symlink(path.dirname(target.workspaceRoot), links);
      assert.strictEqual((yield* inspect.pipe(Effect.flip)).code, "unsafe_workspace");
      assert.isFalse(yield* fs.exists(target.worktreePath));
    }).pipe(Effect.provide(layer)),
);
