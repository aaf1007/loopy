import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

import { LOOPY_RELAY_STACK } from "./src/deploymentConfig.ts";
import * as RelayWorker from "./src/worker.ts";

export const makeLoopyStack = (state = Cloudflare.state()) =>
  Alchemy.Stack(
    LOOPY_RELAY_STACK,
    { providers: Cloudflare.providers(), state },
    Effect.gen(function* () {
      const api = yield* RelayWorker.Api;
      return { workerName: api.workerName, url: api.url };
    }).pipe(Effect.provide(RelayWorker.layer)),
  );

export default makeLoopyStack();
