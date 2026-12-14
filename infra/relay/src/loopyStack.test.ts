import * as Test from "@alchemy.run/test/Vitest";
import { Stage } from "alchemy/Stage";
import { inMemoryState } from "alchemy/State";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";

import { makeLoopyStack } from "../alchemy.loopy.ts";

const { test } = Test.make({ providers: Layer.empty, state: inMemoryState() });

test(
  "binds existing Hyperdrive without provisioning a database or telemetry services",
  Effect.gen(function* () {
    const config = ConfigProvider.fromUnknown({
      CLOUDFLARE_API_TOKEN: "fixture",
      CLOUDFLARE_ACCOUNT_ID: "00000000000000000000000000000000",
      RELAY_API_ZONE_NAME: "example.com",
      RELAY_TUNNEL_ZONE_NAME: "example.com",
      CLERK_PUBLISHABLE_KEY: "pk_test_fixture",
      CLERK_SECRET_KEY: "sk_test_fixture",
      CLERK_JWT_AUDIENCE: "loopy-relay",
    });
    const stack = makeLoopyStack(inMemoryState()).pipe(
      Effect.provide(ConfigProvider.layer(config)),
    );
    const { resources, bindings, actions } = yield* stack.pipe(
      Effect.provideService(Stage, "prod"),
    );
    expect(bindings.Api?.map((binding) => binding.sid)).toContain("RelayHyperdrive");
    expect(Object.keys(resources)).not.toContain("RelayHyperdrive");
    expect(
      Object.values(resources)
        .map((resource) => resource.Type)
        .join(" "),
    ).not.toMatch(/PlanetScale|Axiom|R2Bucket/i);
    expect(actions).not.toHaveProperty("PublishClientConfig");
  }),
);
