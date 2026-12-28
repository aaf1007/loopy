import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { T3_HOME } from "../e2e.config.ts";

export const checkoutFixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const html = yield* fs.readFileString(
    path.join(import.meta.dirname, "fixtures/checkout/checkout.html"),
  );
  const workers = path.join(T3_HOME, "userdata", "checkout-workers");
  const workerIds = fs.readDirectory(workers).pipe(Effect.orElseSucceed((): string[] => []));
  const original = yield* workerIds;
  const current = Effect.map(workerIds, (list) => list.filter((id) => !original.includes(id)));
  const regress = Effect.gen(function* () {
    const [id] = yield* current;
    if (!id) return yield* Effect.die("No private worktree");
    const file = path.join(workers, id, "checkout.html");
    const content = yield* fs.readFileString(file);
    yield* fs.writeFileString(
      file,
      content.replace("subtotalCents >= 5000", "subtotalCents >= 5100"),
    );
  });
  return {
    html,
    current,
    regress,
    originalContent: (root: string) => fs.readFileString(path.join(root, "checkout.html")),
  };
});
