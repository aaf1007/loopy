import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import { BotError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { memorySearch, type MemorySearch } from "./MemoryVectors.ts";

const revision = "bf8b056651a2c21b8d2565580b8569da283cab23";
const base = `https://huggingface.co/minishlab/potion-base-8M/resolve/${revision}`;
const vocabulary = {
  name: "vocab.txt",
  size: 219_690,
  digest: "1394523a67ddd404a825428018c0582a6998bcfa044ecbcbf1f4d71adb94c61c",
};
const vectors = {
  name: "model.safetensors",
  size: 30_236_760,
  digest: "f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2",
};

const unavailable = () =>
  new BotError({
    code: "offline",
    message: "Could not load the local search model. Text search is still available.",
  });

export const make = Effect.fn("MemoryModel.make")(function* (directory: string) {
  const digest = yield* Digest.Digest;
  const verified = Effect.fn("MemoryModel.verified")(function* (
    data: Uint8Array,
    asset: typeof vectors,
  ) {
    return (
      data.byteLength === asset.size &&
      Hex.encode(yield* digest.digest(Digest.sha256, data)) === asset.digest
    );
  });
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const client = yield* HttpClient.HttpClient;
  const root = path.join(directory, "local-search", revision);
  const lock = yield* Semaphore.make(1);
  let model: MemorySearch | undefined;

  const assetBytes = Effect.fn("MemoryModel.assetBytes")(function* (
    asset: typeof vectors,
    mode: "install" | "offline",
  ) {
    const target = path.join(root, asset.name);
    const size = yield* fs.stat(target).pipe(
      Effect.map((stat) => Number(stat.size)),
      Effect.orElseSucceed(() => 0),
    );
    if (size === asset.size) {
      const cached = yield* fs.readFile(target);
      if (yield* verified(cached, asset)) return cached;
    }
    if (mode === "offline") return yield* unavailable();
    const response = yield* client
      .get(`${base}/${asset.name}`)
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    const bytes = new Uint8Array(asset.size);
    let position = 0;
    yield* Stream.runForEach(response.stream, (chunk) => {
      if (position + chunk.length > bytes.length) return Effect.fail(unavailable());
      bytes.set(chunk, position);
      position += chunk.length;
      return Effect.void;
    });
    if (position !== asset.size || !(yield* verified(bytes, asset))) return yield* unavailable();
    yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });
    const temp = yield* fs.makeTempDirectoryScoped({ directory: root, prefix: ".download-" });
    const staged = path.join(temp, asset.name);
    yield* fs.writeFile(staged, bytes, { mode: 0o600 });
    yield* fs.rename(staged, target);
    return bytes;
  }, Effect.scoped);

  const load = Effect.fn("MemoryModel.load")(function* (mode: "install" | "offline") {
    if (model) return model;
    const words = yield* assetBytes(vocabulary, mode);
    const table = yield* assetBytes(vectors, mode);
    // This exact, verified safetensors file has a single 29528 x 256 F32 tensor after its 88-byte header.
    model = memorySearch({
      tokens: new TextDecoder().decode(words).trimEnd().split("\n"),
      weights: new Float32Array(table.buffer, table.byteOffset + 88, 29528 * 256),
      width: 256,
    });
    return model;
  }, lock.withPermits(1));
  return {
    install: load("install").pipe(
      Effect.timeout("60 seconds"),
      Effect.mapError(unavailable),
      Effect.asVoid,
    ),
    offline: load("offline").pipe(
      Effect.timeout("2 seconds"),
      Effect.orElseSucceed(() => undefined),
    ),
  };
});
