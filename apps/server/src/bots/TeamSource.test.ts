import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { checkoutFixture, checkoutLayer } from "./checkout/CheckoutFixture.testkit.ts";
import * as Source from "./TeamSource.ts";

const ask = { member: { id: "scout", revision: 1 }, text: "What happens to an expired invite?" };
const invite = "src/[user]/invite.ts";
const initial = "export const expired = 'Ask for a new invite.';\n";
const demo = Effect.gen(function* () {
  const { fs, path, git, target } = yield* checkoutFixture(false);
  const file = (name: string) => path.join(target.workspaceRoot, name);
  yield* fs.makeDirectory(path.dirname(file(invite)), { recursive: true });
  yield* fs.writeFileString(file(invite), initial);
  yield* fs.writeFileString(file("customer.txt"), "never share");
  yield* fs.writeFileString(file("secret.ts"), "private");
  yield* fs.writeFileString(file("helper.ts"), 'const apiKey = "fixture1234";');
  yield* fs.writeFileString(file("large.ts"), "x".repeat(262145));
  yield* fs.writeFileString(file("truncated.ts"), "x".repeat(16000));
  yield* fs.writeFileString(file("media.ts"), "abc\0def");
  yield* fs.symlink(file("customer.txt"), file("read.ts"));
  yield* git("add", "--all");
  yield* git("commit", "-qm", "Invites");
  yield* git("worktree", "add", "--detach", target.worktreePath, "HEAD");
  return { fs, git, target, file, ...(yield* Source.make) };
});

it.live("reads only the matching committed source, honoring the selected checkout", () =>
  Effect.gen(function* () {
    const {
      fs,
      git,
      file,
      target: { workspaceRoot, worktreePath },
      read,
    } = yield* demo;
    yield* fs.writeFileString(file(invite), "private pending edit");
    const result = yield* read(workspaceRoot, null, [ask]);
    assert.deepEqual(result.files, [{ memberId: "scout", file: invite, text: initial }]);
    yield* git("add", invite);
    yield* git("commit", "-qm", "Change in main only");
    const worker = yield* read(workspaceRoot, worktreePath, [ask]);
    assert.strictEqual(worker.revision, result.revision);
    assert.notEqual(worker.identity, result.identity);
    assert.deepEqual(worker.files, result.files);
    assert.notEqual((yield* read(workspaceRoot, null, [ask])).revision, result.revision);
    const excerpt = yield* read(workspaceRoot, null, [{ ...ask, file: "truncated.ts" }]);
    assert.strictEqual(excerpt.files[0]?.text.length, 12000);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.live("refuses unsafe, ambiguous, uncommitted and cross-project input", () =>
  Effect.gen(function* () {
    const {
      target: { workspaceRoot },
      file,
      fs,
      read,
    } = yield* demo;
    yield* fs.writeFileString(file("draft.ts"), "private");
    const other = yield* checkoutFixture();
    assert.isTrue(yield* Effect.isFailure(read(workspaceRoot, other.target.worktreePath, [ask])));
    assert.isTrue(
      yield* Effect.isFailure(read(workspaceRoot, null, [{ ...ask, text: "unrelated" }])),
    );
    for (const path of [
      "../customer.txt",
      "secret.ts",
      "helper.ts",
      "read.ts",
      "media.ts",
      "large.ts",
      "draft.ts",
      ".git/config",
    ]) {
      assert.isTrue(
        yield* Effect.isFailure(read(workspaceRoot, null, [{ ...ask, file: path }])),
        path,
      );
    }
  }).pipe(Effect.provide(checkoutLayer)),
);
