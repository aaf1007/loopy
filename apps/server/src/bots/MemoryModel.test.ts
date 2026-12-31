import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as MemoryModel from "./MemoryModel.ts";

it.effect("reads locally during turns and rejects corrupt downloads without installing files", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const calls: string[] = [];
    const client = HttpClient.make((request) => {
      calls.push(request.url);
      const length = calls.length === 1 ? 219_690 : 219_691;
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, new Response(new Uint8Array(length))),
      );
    });
    const model = yield* MemoryModel.make(directory).pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );
    assert.isUndefined(yield* model.offline);
    assert.isEmpty(calls);
    for (const attempts of [1, 2]) {
      const error = yield* Effect.flip(model.install);
      assert.equal(error.code, "offline");
      assert.isUndefined(yield* model.offline);
      assert.lengthOf(calls, attempts);
      assert.match(
        calls.at(-1)!,
        /^https:\/\/huggingface\.co\/minishlab\/potion-base-8M\/resolve\/[a-f0-9]{40}\/vocab\.txt$/,
      );
      assert.isEmpty(yield* fs.readDirectory(directory));
    }
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeCrypto.layer, NodeServices.layer))),
);
