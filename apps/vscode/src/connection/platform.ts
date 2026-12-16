import { TokenStore } from "@t3tools/client-runtime/authorization";
import {
  BearerConnectionProfile,
  ConnectionBlockedError,
  ConnectionTransientError,
  Connectivity,
  CredentialStore,
  makePullRequestRoutingPermissions,
  ProfileStore,
  PullRequestRoutingPermissions,
  Wakeups,
} from "@t3tools/client-runtime/connection";
import {
  ClientCapabilities,
  ConnectionCatalogDocument,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  Persistence,
  PlatformConnectionSource,
  putRemoteDpopTokenInCatalog,
  registerConnectionInCatalog,
  removeCatalogValue,
  removeConnectionFromCatalog,
  replaceCatalogValue,
  setConnectionEnabledInCatalog,
  setRoutesInCatalog,
} from "@t3tools/client-runtime/platform";
import { deriveWsBaseUrl } from "@t3tools/client-runtime/environment";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";

/** The slice of `vscode.SecretStorage` the connection uses. */
export interface SecretStore {
  readonly onDidChange?: (listener: (event: { key: string }) => void) => { dispose(): void };
  readonly get: (key: string) => PromiseLike<string | undefined>;
  readonly store: (key: string, value: string) => PromiseLike<void>;
  readonly delete: (key: string) => PromiseLike<void>;
}

export interface ConnectionPlatformHost {
  readonly secrets: SecretStore;
  /** Whether a live, loopback runtime record names exactly this origin right now. */
  readonly isLiveOrigin: (httpBaseUrl: string) => Promise<boolean>;
  /** Defaults to `globalThis.WebSocket`, which the extension host's Node provides. */
  readonly webSocketConstructor?: Socket.WebSocketConstructor["Service"];
  readonly appVersion?: string;
}

// Profiles, routes and credentials share one SecretStorage entry, so nothing about a paired
// environment lands in settings, workspace state or webview data.
export const CONNECTION_CATALOG_SECRET_KEY = "loopy.connection-catalog.v1";

const CatalogJson = Schema.fromJsonString(ConnectionCatalogDocument);
const decodeCatalog = Schema.decodeUnknownOption(CatalogJson);
const encodeCatalog = Schema.encodeSync(CatalogJson);

const storageError = (detail: string) =>
  new ConnectionTransientError({ reason: "remote-unavailable", detail });

const unsupported = () =>
  new ConnectionBlockedError({
    reason: "unsupported",
    detail: "The VS Code extension connects only to Loopy running on this computer.",
  });

const makeCatalog = Effect.fn("vscode.connection.makeCatalog")(function* (secrets: SecretStore) {
  const lock = yield* Semaphore.make(1);
  const read = Effect.tryPromise({
    try: () => Promise.resolve(secrets.get(CONNECTION_CATALOG_SECRET_KEY)),
    catch: () => storageError("Could not read the saved Loopy connection."),
  }).pipe(
    // An unreadable entry is dropped rather than trusted; the user pairs again.
    Effect.map((raw) =>
      raw === undefined
        ? EMPTY_CONNECTION_CATALOG_DOCUMENT
        : Option.getOrElse(decodeCatalog(raw), () => EMPTY_CONNECTION_CATALOG_DOCUMENT),
    ),
  );
  const update = (transform: (document: ConnectionCatalogDocument) => ConnectionCatalogDocument) =>
    lock.withPermit(
      Effect.flatMap(read, (document) => {
        const next = transform(document);
        const isEmpty =
          next.targets.length === 0 &&
          next.profiles.length === 0 &&
          next.credentials.length === 0 &&
          next.remoteDpopTokens.length === 0;
        return Effect.tryPromise({
          try: () =>
            Promise.resolve(
              isEmpty
                ? secrets.delete(CONNECTION_CATALOG_SECRET_KEY)
                : secrets.store(CONNECTION_CATALOG_SECRET_KEY, encodeCatalog(next)),
            ),
          catch: () => storageError("Could not save the Loopy connection."),
        });
      }),
    );
  return { read, update };
});

const persistenceError = (
  operation: Persistence.ConnectionPersistenceError["operation"],
  error: ConnectionTransientError,
) => new Persistence.ConnectionPersistenceError({ operation, message: error.message });

const refuseProfile = Effect.fn("vscode.ConnectionProfileStore.put")(() =>
  Effect.fail(unsupported()),
);

export const SERVER_GONE_DETAIL = "Loopy is not running at its saved address.";

const layerStorage = (secrets: SecretStore, isLiveOrigin: ConnectionPlatformHost["isLiveOrigin"]) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const catalog = yield* makeCatalog(secrets);
      // The bearer broker reads the credential before every attempt that would carry it, so a
      // stale record or a port now owned by another process never receives it.
      const requireLiveOrigin = Effect.fn("vscode.connection.requireLiveOrigin")(function* (
        connectionId: string,
      ) {
        const document = yield* catalog.read;
        const profile = document.profiles.find((value) => value.connectionId === connectionId);
        const live =
          profile?._tag === "BearerConnectionProfile" &&
          (yield* Effect.promise(() => isLiveOrigin(profile.httpBaseUrl)));
        if (!live) {
          return yield* new ConnectionTransientError({
            reason: "endpoint-unavailable",
            detail: SERVER_GONE_DETAIL,
          });
        }
      });
      const routingPermissions = yield* makePullRequestRoutingPermissions({
        read: catalog.read.pipe(Effect.map((document) => document.githubRoutingPermissions ?? [])),
        write: (githubRoutingPermissions) =>
          catalog.update((document) => ({ ...document, githubRoutingPermissions })),
      });
      return Context.make(
        Persistence.ConnectionTargetStore,
        Persistence.ConnectionTargetStore.of({
          list: catalog.read.pipe(
            Effect.map((document) => document.targets),
            Effect.mapError((error) => persistenceError("list-targets", error)),
          ),
          listDisabled: catalog.read.pipe(
            Effect.map((document) => document.disabledEnvironmentIds),
            Effect.mapError((error) => persistenceError("list-disabled-targets", error)),
          ),
        }),
      ).pipe(
        Context.add(PullRequestRoutingPermissions, routingPermissions),
        Context.add(
          Persistence.ConnectionRegistrationStore,
          Persistence.ConnectionRegistrationStore.of({
            register: Effect.fn("vscode.ConnectionRegistrationStore.register")(
              (registration, routes) =>
                catalog
                  .update((document) => registerConnectionInCatalog(document, registration, routes))
                  .pipe(Effect.mapError((error) => persistenceError("register-connection", error))),
            ),
            setRoutes: Effect.fn("vscode.ConnectionRegistrationStore.setRoutes")(
              (environmentId, routes) =>
                catalog
                  .update((document) => setRoutesInCatalog(document, environmentId, routes))
                  .pipe(
                    Effect.mapError((error) => persistenceError("set-connection-routes", error)),
                  ),
            ),
            remove: Effect.fn("vscode.ConnectionRegistrationStore.remove")((environmentId) =>
              catalog
                .update((document) => removeConnectionFromCatalog(document, environmentId))
                .pipe(Effect.mapError((error) => persistenceError("remove-connection", error))),
            ),
            setEnabled: Effect.fn("vscode.ConnectionRegistrationStore.setEnabled")(
              (environmentId, enabled) =>
                catalog
                  .update((document) =>
                    setConnectionEnabledInCatalog(document, environmentId, enabled),
                  )
                  .pipe(
                    Effect.mapError((error) => persistenceError("set-connection-enabled", error)),
                  ),
            ),
          }),
        ),
        Context.add(
          ProfileStore.ConnectionProfileStore,
          ProfileStore.make({
            get: (connectionId) =>
              catalog.read.pipe(
                Effect.map((document) =>
                  Option.fromUndefinedOr(
                    document.profiles.find((profile) => profile.connectionId === connectionId),
                  ),
                ),
              ),
            // Only learned routes and SSH write here. A learned route reuses the bearer on an
            // address the server advertises, such as its LAN or tailnet, so none is accepted.
            put: refuseProfile,
            remove: (connectionId) =>
              catalog.update((document) => ({
                ...document,
                profiles: removeCatalogValue(
                  document.profiles,
                  (value) => value.connectionId,
                  connectionId,
                ),
              })),
          }),
        ),
        Context.add(
          CredentialStore.ConnectionCredentialStore,
          CredentialStore.make({
            get: (connectionId) =>
              requireLiveOrigin(connectionId).pipe(
                Effect.andThen(catalog.read),
                Effect.map((document) =>
                  Option.fromUndefinedOr(
                    document.credentials.find((entry) => entry.connectionId === connectionId)
                      ?.credential,
                  ),
                ),
              ),
            put: (connectionId, credential) =>
              catalog.update((document) => ({
                ...document,
                credentials: replaceCatalogValue(
                  document.credentials,
                  (value) => value.connectionId,
                  { connectionId, credential },
                ),
              })),
            remove: (connectionId) =>
              catalog.update((document) => ({
                ...document,
                credentials: removeCatalogValue(
                  document.credentials,
                  (value) => value.connectionId,
                  connectionId,
                ),
              })),
          }),
        ),
        Context.add(
          TokenStore.RemoteDpopAccessTokenStore,
          TokenStore.make({
            get: (environmentId) =>
              catalog.read.pipe(
                Effect.map((document) =>
                  Option.fromUndefinedOr(
                    document.remoteDpopTokens.find(
                      (token) => token.environmentId === environmentId,
                    ),
                  ),
                ),
              ),
            put: (token) =>
              catalog.update((document) => putRemoteDpopTokenInCatalog(document, token)),
            remove: (environmentId) =>
              catalog.update((document) => ({
                ...document,
                remoteDpopTokens: removeCatalogValue(
                  document.remoteDpopTokens,
                  (value) => value.environmentId,
                  environmentId,
                ),
              })),
          }),
        ),
      );
    }),
  );

const none = Effect.fn("vscode.EnvironmentCacheStore.load")(() => Effect.succeedNone);
const skip = Effect.fn("vscode.EnvironmentCacheStore.write")(() => Effect.void);

// Views are not cached across sessions, so disconnecting leaves no private data on disk.
const layerNoEnvironmentCache = Layer.succeed(
  Persistence.EnvironmentCacheStore,
  Persistence.EnvironmentCacheStore.of({
    loadShell: none,
    saveShell: skip,
    loadThread: none,
    saveThread: skip,
    removeThread: skip,
    loadServerConfig: none,
    saveServerConfig: skip,
    loadVcsRefs: none,
    saveVcsRefs: skip,
    removeVcsRefs: skip,
    clearVcsRefs: skip,
    clear: skip,
  }),
);

const refuseSsh = Effect.fn("vscode.SshEnvironmentGateway.refuse")(() =>
  Effect.fail(unsupported()),
);

const layerCapabilities = (appVersion: string | undefined) =>
  Layer.succeedContext(
    Context.make(
      ClientCapabilities.CloudSession,
      ClientCapabilities.CloudSession.of({
        identity: Effect.succeedNone,
        clerkToken: Effect.fail(unsupported()),
      }),
    ).pipe(
      Context.add(
        ClientCapabilities.RelayDeviceIdentity,
        ClientCapabilities.RelayDeviceIdentity.of({ deviceId: Effect.succeedNone }),
      ),
      Context.add(
        ClientCapabilities.PrimaryEnvironmentAuth,
        ClientCapabilities.PrimaryEnvironmentAuth.of({ bearerToken: Effect.succeedNone }),
      ),
      Context.add(
        ClientCapabilities.ClientPresentation,
        ClientCapabilities.ClientPresentation.of({
          // `ClientSurface` has no VS Code entry yet; the label names it in Sharing & access.
          metadata: {
            label: "VS Code",
            deviceType: "desktop",
            ...(appVersion ? { appVersion } : {}),
          },
        }),
      ),
      Context.add(
        ClientCapabilities.SshEnvironmentGateway,
        ClientCapabilities.SshEnvironmentGateway.of({
          provision: refuseSsh,
          prepare: refuseSsh,
          disconnect: Effect.fn("vscode.SshEnvironmentGateway.disconnect")(() => Effect.void),
        }),
      ),
    ),
  );

// Proofs always fail, so pairing exchanges for a bearer session, as the desktop's local backends do.
const noRelay = (method: string, url: string) =>
  new ManagedRelay.ManagedRelayDpopProofCreationError({
    method,
    url,
    cause: "T3 Connect is not available in the VS Code extension.",
  });
const layerNoRelay = Layer.mergeAll(
  Layer.succeed(
    ManagedRelay.ManagedRelayDpopSigner,
    ManagedRelay.ManagedRelayDpopSigner.of({
      thumbprint: Effect.die("T3 Connect is not available in the VS Code extension."),
      createProof: Effect.fn("vscode.ManagedRelayDpopSigner.createProof")((input) =>
        Effect.fail(noRelay(input.method, input.url)),
      ),
    }),
  ),
  // Unreachable: nothing registers a relay route, and `CloudSession` refuses first.
  Layer.mock(ManagedRelay.ManagedRelayClient)({ relayUrl: "" }),
);

export const layer = (host: ConnectionPlatformHost) =>
  Layer.mergeAll(
    layerStorage(host.secrets, host.isLiveOrigin),
    layerNoEnvironmentCache,
    layerCapabilities(host.appVersion),
    layerNoRelay,
    // Loopback does not depend on the OS network state.
    Connectivity.layer({ status: Effect.succeed("online"), changes: Stream.never }),
    // Retries the user asks for go straight to the registry.
    Wakeups.layer({ changes: Stream.never }),
    Layer.succeed(
      PlatformConnectionSource.PlatformConnectionSource,
      PlatformConnectionSource.PlatformConnectionSource.of({ registrations: Stream.empty }),
    ),
    host.webSocketConstructor
      ? Layer.succeed(Socket.WebSocketConstructor, host.webSocketConstructor)
      : Socket.layerWebSocketConstructorGlobal,
  );

/** The saved local environment's address, read without a runtime. */
export const readSavedProfile = (secrets: SecretStore) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const catalog = yield* makeCatalog(secrets);
      const document = yield* catalog.read;
      return document.profiles.find((profile) => profile._tag === "BearerConnectionProfile");
    }).pipe(Effect.orElseSucceed(() => undefined)),
  );

/** Points the saved profile at a new origin. Call only with no runtime open and a verified server. */
export const moveSavedProfile = (secrets: SecretStore, connectionId: string, httpBaseUrl: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const catalog = yield* makeCatalog(secrets);
      yield* catalog.update((document) => ({
        ...document,
        profiles: document.profiles.map((profile) =>
          profile._tag === "BearerConnectionProfile" && profile.connectionId === connectionId
            ? new BearerConnectionProfile({
                ...profile,
                httpBaseUrl,
                wsBaseUrl: deriveWsBaseUrl(httpBaseUrl),
              })
            : profile,
        ),
      }));
    }),
  );
