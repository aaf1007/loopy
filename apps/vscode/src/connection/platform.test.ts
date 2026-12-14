import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  CredentialStore,
  ProfileStore,
} from "@t3tools/client-runtime/connection";
import {
  ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
} from "@t3tools/client-runtime/platform";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ConnectionPlatform from "./platform.ts";

const environmentId = EnvironmentId.make("env-local");
const encodeCatalog = Schema.encodeSync(Schema.fromJsonString(ConnectionCatalogDocument));
const LOCAL = "http://127.0.0.1:3773/";
const CONNECTION_ID = "bearer:env-local:http://127.0.0.1:3773";

const profile = (connectionId: string, httpBaseUrl: string) =>
  new BearerConnectionProfile({
    connectionId,
    environmentId,
    label: "Test machine",
    httpBaseUrl,
    wsBaseUrl: httpBaseUrl.replace("http", "ws"),
  });

class MemorySecrets {
  readonly values = new Map<string, string>();
  get = async (key: string) => this.values.get(key);
  store = async (key: string, value: string) => void this.values.set(key, value);
  delete = async (key: string) => void this.values.delete(key);
}

const savedSecrets = () => {
  const secrets = new MemorySecrets();
  secrets.values.set(
    ConnectionPlatform.CONNECTION_CATALOG_SECRET_KEY,
    encodeCatalog({
      ...EMPTY_CONNECTION_CATALOG_DOCUMENT,
      profiles: [profile(CONNECTION_ID, LOCAL)],
      credentials: [
        {
          connectionId: CONNECTION_ID,
          credential: new BearerConnectionCredential({ token: "secret" }),
        },
      ],
    }),
  );
  return secrets;
};

const layer = (secrets: MemorySecrets, liveOrigin: string | null) =>
  ConnectionPlatform.layer({
    secrets,
    isLiveOrigin: async (httpBaseUrl) => httpBaseUrl === liveOrigin,
  });

const readCredential = Effect.gen(function* () {
  const credentials = yield* CredentialStore.ConnectionCredentialStore;
  return yield* credentials.get(CONNECTION_ID);
});

describe("connection platform", () => {
  it.effect("refuses learned routes, which would carry the credential off loopback", () => {
    const secrets = new MemorySecrets();
    return Effect.gen(function* () {
      const profiles = yield* ProfileStore.ConnectionProfileStore;
      const exit = yield* Effect.exit(
        profiles.put(profile(`learned:lan@${CONNECTION_ID}`, "http://192.168.1.20:3773/")),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect(secrets.values.size).toBe(0);
    }).pipe(Effect.provide(layer(secrets, LOCAL)));
  });

  it.effect("hands out the credential while a live record names the saved address", () =>
    Effect.gen(function* () {
      const credential = yield* readCredential;
      expect(Option.getOrUndefined(credential)).toEqual(
        new BearerConnectionCredential({ token: "secret" }),
      );
    }).pipe(Effect.provide(layer(savedSecrets(), LOCAL))),
  );

  it.effect("withholds the credential from a stale or moved record", () =>
    Effect.gen(function* () {
      for (const liveOrigin of [null, "http://127.0.0.1:4000/"]) {
        const exit = yield* Effect.exit(
          readCredential.pipe(Effect.provide(layer(savedSecrets(), liveOrigin))),
        );
        expect(Exit.isFailure(exit)).toBe(true);
      }
    }),
  );

  it.effect("deletes the secret once nothing is saved", () => {
    const secrets = savedSecrets();
    return Effect.gen(function* () {
      const credentials = yield* CredentialStore.ConnectionCredentialStore;
      yield* credentials.remove(CONNECTION_ID);
      const profiles = yield* ProfileStore.ConnectionProfileStore;
      yield* profiles.remove(CONNECTION_ID);
      expect(secrets.values.size).toBe(0);
    }).pipe(Effect.provide(layer(secrets, LOCAL)));
  });
});
