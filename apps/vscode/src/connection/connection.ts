import { t } from "../strings";
import {
  chatAccessChanges,
  checking,
  runChatCommand,
  type ChatCommand,
  type ChatAccess,
} from "./chat";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { followStreamInEnvironment } from "@t3tools/client-runtime/state/runtime";
import {
  makeEnvironmentShellState,
  ShellSnapshotLoader,
} from "@t3tools/client-runtime/state/shell";
import {
  makeEnvironmentThreadState,
  BoundedThreadSnapshotLoader,
  ThreadHistoryController,
} from "@t3tools/client-runtime/state/threads";
import {
  fromEnvironmentShellState,
  fromEnvironmentThreadState,
  type ReadOnlyThreadsRuntimeAdapter,
  type RuntimeConnectionSnapshot,
} from "../threads/runtimeBoundary.ts";
import {
  Connection,
  presentConnectionState,
  ConnectionOnboarding,
  EnvironmentRegistry,
  orchestrationProtocolCompatibilityError,
} from "@t3tools/client-runtime/connection";
import { fetchRemoteEnvironmentDescriptor } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import { resolveRemotePairingTarget } from "@t3tools/shared/remote";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import {
  discoverLocalServer,
  type LocalServerDiscovery,
  type LocalServerHost,
} from "./localServer.ts";
import * as ConnectionPlatform from "./platform.ts";
import {
  allowedActions,
  discoveryStatus,
  incompatibleStatus,
  OPEN_LOOPY_DETAIL,
  type LoopyConnectionStatus,
  type LoopyConnectionView,
  savedEnvironmentStatus,
} from "./status.ts";

export interface LoopyConnectionHost extends LocalServerHost {
  readonly secrets: ConnectionPlatform.SecretStore;
  readonly onExternalSignOut?: () => void;
  /** `vscode.workspace.isTrusted`. */
  readonly isWorkspaceTrusted: () => boolean;
  /** `vscode.env.remoteName`: set in Remote SSH, WSL, containers and Codespaces. */
  readonly remoteName: () => string | undefined;
  /** Native, masked input. Undefined when the user cancels. */
  readonly promptPairingCode: () => PromiseLike<string | undefined>;
  /** Receives fixed messages only; never credentials, codes or addresses. */
  readonly log: (message: string) => void;
  readonly webSocketConstructor?: ConnectionPlatform.ConnectionPlatformHost["webSocketConstructor"];
  readonly appVersion?: string;
}

export interface DisconnectResult {
  readonly revokeInstructions: string | null;
}

export interface LoopyConnection {
  readonly threads: ReadOnlyThreadsRuntimeAdapter;
  readonly access: () => ChatAccess;
  readonly execute: (environmentId: EnvironmentId, command: ChatCommand) => Promise<boolean>;
  readonly view: () => LoopyConnectionView;
  readonly subscribe: (listener: (view: LoopyConnectionView) => void) => () => void;
  /** Restores a saved session. Sends nothing until the local server is validated. */
  readonly start: () => Promise<void>;
  /** Pairs through native input. Only the extension host calls this with a code. */
  readonly connect: () => Promise<void>;
  readonly retry: () => Promise<void>;
  readonly disconnect: () => Promise<DisconnectResult | null>;
  /** Accepts only `{ type: "connect" | "retry" | "disconnect" }`; anything else is dropped. */
  readonly handleWebviewMessage: (message: unknown) => Promise<void>;
  readonly dispose: () => Promise<void>;
}

export const REVOKE_INSTRUCTIONS =
  "VS Code no longer uses its Loopy session. To revoke it, open Loopy, go to Settings → Sharing & access, and remove the VS Code client.";

const WebviewMessage = Schema.Struct({
  type: Schema.Literals(["connect", "retry", "disconnect"]),
});
const decodeWebviewMessage = Schema.decodeUnknownOption(WebviewMessage, {
  onExcessProperty: "error",
});

const makeLayer = (host: LoopyConnectionHost) =>
  Layer.mergeAll(
    SecureRandom.layerWebCrypto,
    ShellSnapshotLoader.layer,
    BoundedThreadSnapshotLoader.layer,
    ThreadHistoryController.layer,
  ).pipe(
    Layer.provideMerge(Connection.layer),
    Layer.provideMerge(
      ConnectionPlatform.layer({
        secrets: host.secrets,
        isLiveOrigin: async (httpBaseUrl) => {
          const found = await discoverLocalServer(host);
          return found._tag === "Found" && found.httpBaseUrl === httpBaseUrl;
        },
        ...(host.webSocketConstructor ? { webSocketConstructor: host.webSocketConstructor } : {}),
        ...(host.appVersion ? { appVersion: host.appVersion } : {}),
      }),
    ),
    Layer.provideMerge(FetchHttpClient.layer),
  );

type Runtime = ManagedRuntime.ManagedRuntime<
  Layer.Success<ReturnType<typeof makeLayer>>,
  Layer.Error<ReturnType<typeof makeLayer>>
>;

interface SavedState {
  readonly environmentId: EnvironmentId;
  readonly phase: RuntimeConnectionSnapshot["phase"];
  readonly status: LoopyConnectionStatus;
}

type PairingOutcome =
  | { readonly _tag: "Paired" }
  | { readonly _tag: "Cancelled" }
  | { readonly _tag: "Refused"; readonly status: LoopyConnectionStatus };

/**
 * The extension host's only connection owner. Webviews observe `view` and send intents; a
 * hidden or reloaded view never creates another runtime.
 */
export function createLoopyConnection(input: LoopyConnectionHost): LoopyConnection {
  let storageFailure: LoopyConnectionStatus | null = null;
  // SecretStorage notifies every window, including the writer. Compare revisions without retaining a token.
  const revision = async (value: string | undefined) => {
    if (value === undefined) return null;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Buffer.from(digest).toString("hex");
  };
  let catalogRevision: string | null | undefined;
  let secretSubscription: { dispose(): void } | undefined;
  async function useSecrets<A>(operation: () => PromiseLike<A>): Promise<A> {
    try {
      return await operation();
    } catch (error) {
      storageFailure = {
        phase: "storage-error",
        detail: t(
          "VS Code could not access secure storage. Unlock your system keychain, then retry. Remove any unused VS Code session in Loopy under Sharing & access.",
        ),
      };
      publish();
      throw error;
    }
  }
  const host: LoopyConnectionHost = {
    ...input,
    secrets: {
      get: async (key) => {
        const value = await useSecrets(() => input.secrets.get(key));
        if (catalogRevision === undefined) catalogRevision = await revision(value);
        return value;
      },
      store: async (key, value) => {
        await useSecrets(() => input.secrets.store(key, value));
        catalogRevision = await revision(value);
      },
      delete: async (key) => {
        await useSecrets(() => input.secrets.delete(key));
        catalogRevision = null;
      },
    },
  };
  const listeners = new Set<(view: LoopyConnectionView) => void>();
  let runtime: Runtime | null = null;
  let access: ChatAccess = checking;
  let accessGeneration = 0;
  let accessSubscription: { dispose(): void } | undefined;
  let watcher: Fiber.Fiber<unknown, unknown> | null = null;
  let disposed = false;
  let discovery: LocalServerDiscovery | null = null;
  let saved: SavedState | null = null;
  let override: LoopyConnectionStatus | null = null;
  let inFlight: Promise<void> | null = null;

  const unavailable = (): LoopyConnectionStatus | null => {
    if (!host.isWorkspaceTrusted()) return { phase: "unavailable", reason: "untrusted-workspace" };
    if (host.remoteName() !== undefined) return { phase: "unavailable", reason: "remote-window" };
    return null;
  };

  const view = (): LoopyConnectionView => {
    const status =
      unavailable() ?? storageFailure ?? override ?? saved?.status ?? discoveryStatus(discovery);
    return { status, actions: allowedActions(status, saved !== null) };
  };

  const publish = () => {
    const current = view();
    for (const listener of listeners) listener(current);
  };

  const getRuntime = (): Runtime => {
    if (runtime !== null) return runtime;
    const created: Runtime = ManagedRuntime.make(makeLayer(host));
    runtime = created;
    // Interrupted in `dispose`; the registry's streams never end on their own.
    watcher = created.runFork(
      Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        yield* SubscriptionRef.changes(registry.entries).pipe(
          Stream.map((entries) => Option.fromUndefinedOr(entries.values().next().value)),
          Stream.switchMap(
            Option.match({
              onNone: () => Stream.make(null),
              onSome: (entry) =>
                registry.stateChanges(entry.target.environmentId).pipe(
                  Stream.map((state): SavedState => ({
                    environmentId: entry.target.environmentId,
                    phase: presentConnectionState(state).phase,
                    status: savedEnvironmentStatus(entry, state),
                  })),
                  Stream.catch(() => Stream.make(null)),
                ),
            }),
          ),
          Stream.runForEach((next) =>
            Effect.sync(() => {
              if (runtime !== created || disposed) return;
              const refresh =
                next?.phase !== saved?.phase || next?.environmentId !== saved?.environmentId;
              saved = next;
              if (refresh) {
                const generation = ++accessGeneration;
                accessSubscription?.dispose();
                access = checking;
                if (next?.phase === "connected" && runtime === created && !disposed) {
                  accessSubscription = subscribeStream(
                    chatAccessChanges(next.environmentId),
                    (value) => {
                      if (
                        generation !== accessGeneration ||
                        runtime !== created ||
                        saved?.phase !== "connected" ||
                        saved.environmentId !== next.environmentId
                      )
                        return;
                      access = value;
                      publish();
                    },
                  );
                }
              }
              publish();
            }),
          ),
        );
      }),
    );
    return created;
  };

  const discover = async () => {
    discovery = await discoverLocalServer(host);
    if (discovery._tag !== "Found") host.log(`Local Loopy server: ${discovery._tag}.`);
    return discovery;
  };

  const closeRuntime = async () => {
    const current = runtime;
    accessSubscription?.dispose();
    access = checking;
    runtime = null;
    saved = null;
    publish();
    if (current === null) return;
    if (watcher !== null) await current.runPromise(Fiber.interrupt(watcher));
    watcher = null;
    await current.dispose();
  };

  /**
   * A restarted server can move ports. The saved address follows only to a validated origin
   * that reports the same environment, and before any runtime reads it.
   */
  const followLocalServer = async (httpBaseUrl: string) => {
    const profile = await ConnectionPlatform.readSavedProfile(host.secrets);
    if (profile === undefined || profile.httpBaseUrl === httpBaseUrl) return;
    const descriptor = await Effect.runPromiseExit(
      fetchRemoteEnvironmentDescriptor({ httpBaseUrl }).pipe(Effect.provide(FetchHttpClient.layer)),
    );
    if (Exit.isFailure(descriptor) || descriptor.value.environmentId !== profile.environmentId) {
      return;
    }
    await closeRuntime();
    await ConnectionPlatform.moveSavedProfile(host.secrets, profile.connectionId, httpBaseUrl);
    host.log("Loopy moved to a new local port; following it.");
  };

  const pair = async (current: Runtime, httpBaseUrl: string): Promise<PairingOutcome> => {
    const descriptorExit = await current.runPromiseExit(
      fetchRemoteEnvironmentDescriptor({ httpBaseUrl }),
    );
    if (Exit.isFailure(descriptorExit)) {
      host.log("Local Loopy server did not identify itself.");
      return { _tag: "Refused", status: { phase: "no-server", detail: t(OPEN_LOOPY_DETAIL) } };
    }
    const descriptor = descriptorExit.value;
    const incompatible = orchestrationProtocolCompatibilityError(descriptor);
    if (incompatible !== null) {
      return { _tag: "Refused", status: incompatibleStatus(incompatible.serverUpdateRequired) };
    }

    const input = (await host.promptPairingCode())?.trim();
    if (!input) return { _tag: "Cancelled" };
    const credential = pairingCredentialFor(input, httpBaseUrl);
    if (credential === null) {
      host.log("Pairing input was refused: it names a different server.");
      return {
        _tag: "Refused",
        status: {
          phase: "sign-in-required",
          detail: t(
            "That pairing link is for a different server. Create a pairing code in Loopy on this computer.",
          ),
        },
      };
    }

    const paired = await current.runPromiseExit(
      Effect.gen(function* () {
        const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        const environmentId = yield* onboarding.registerPairing({
          host: httpBaseUrl,
          pairingCode: credential,
          expectedEnvironmentId: descriptor.environmentId,
        });
        // One saved environment: the server this computer runs now.
        const entries = yield* SubscriptionRef.get(registry.entries);
        for (const other of entries.keys()) {
          if (other !== environmentId) yield* registry.remove(other).pipe(Effect.ignore);
        }
      }),
    );
    if (Exit.isFailure(paired)) {
      host.log("Pairing with the local Loopy server failed.");
      return {
        _tag: "Refused",
        status: {
          phase: "sign-in-required",
          detail: t(
            "Loopy did not accept that pairing code. Create a new one in Loopy, then connect.",
          ),
        },
      };
    }
    host.log("Paired with the local Loopy server.");
    return { _tag: "Paired" };
  };

  /** Closes the socket and clears the credential and caches; the server and other clients are untouched. */
  const removeSaved = async (current: Runtime, environmentId: EnvironmentId) => {
    const removed = await current.runPromiseExit(
      Effect.gen(function* () {
        const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
        yield* registry.remove(environmentId);
      }),
    );
    if (Exit.isFailure(removed)) {
      host.log("Could not remove the saved Loopy connection; clearing it directly.");
      await host.secrets.delete(ConnectionPlatform.CONNECTION_CATALOG_SECRET_KEY);
    }
  };

  const exclusive = (task: () => Promise<void>): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (inFlight !== null) return inFlight;
    const running = task()
      .catch((error: unknown) => {
        if (!storageFailure) throw error;
      })
      .finally(() => {
        inFlight = null;
        publish();
      });
    inFlight = running;
    return running;
  };

  const restore = async () => {
    const found = await discover();
    if (found._tag === "Found") await followLocalServer(found.httpBaseUrl);
    // With no server, a saved session still loads so it can be shown and disconnected; the
    // credential store refuses it until a live record names its address.
    if (
      !storageFailure &&
      (found._tag === "Found" || (await ConnectionPlatform.readSavedProfile(host.secrets)))
    ) {
      getRuntime();
    }
  };

  const onSecretChange = async ({ key }: { key: string }) => {
    if (key !== ConnectionPlatform.CONNECTION_CATALOG_SECRET_KEY) return;
    try {
      await inFlight;
      if (disposed || storageFailure || unavailable()) return;
      const next = await revision(await host.secrets.get(key));
      if (next === catalogRevision) return;
      await exclusive(async () => {
        catalogRevision = next;
        override = null;
        if (next === null) host.onExternalSignOut?.();
        await closeRuntime();
        await restore();
      });
    } catch {
      host.log("Could not refresh the saved Loopy session.");
    }
  };

  const start = () =>
    exclusive(async () => {
      if (unavailable()) return;
      secretSubscription ??= input.secrets.onDidChange?.(onSecretChange);
      await restore();
    });

  const connect = () =>
    exclusive(async () => {
      if (unavailable() !== null) return;
      override = { phase: "connecting" };
      publish();
      try {
        const found = await discover();
        if (found._tag !== "Found") {
          override = null;
          return;
        }
        const current = getRuntime();
        const outcome = await pair(current, found.httpBaseUrl);
        override = outcome._tag === "Refused" ? outcome.status : null;
      } catch {
        override = null;
        host.log("Connecting to the local Loopy server failed unexpectedly.");
      }
    });

  const retry = () =>
    exclusive(async () => {
      if (unavailable() !== null) return;
      if (storageFailure) {
        await closeRuntime();
        storageFailure = null;
      }
      override = null;
      const found = await discover();
      if (found._tag !== "Found") return;
      await followLocalServer(found.httpBaseUrl);
      // A fresh runtime connects saved environments on its own.
      if (storageFailure) return;
      if (runtime === null) return void getRuntime();
      if (saved === null) return;
      const environmentId = saved.environmentId;
      await runtime.runPromise(
        Effect.gen(function* () {
          const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
          yield* registry.retryNow(environmentId);
        }),
      );
    });

  const disconnect = async (): Promise<DisconnectResult | null> => {
    await inFlight?.catch(() => undefined);
    let result: DisconnectResult | null = null;
    await exclusive(async () => {
      if (runtime === null || saved === null) return;
      const current = runtime;
      const { environmentId, phase } = saved;
      const revoked =
        phase === "connected" &&
        (await current.runPromise(
          Effect.gen(function* () {
            const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
            return yield* registry.run(
              environmentId,
              executeConnectedEnvironmentHttpRequest({
                group: "auth",
                method: "POST",
                url: (urls) => urls.signOutBearer(),
                timeoutMs: 4000,
                requestInit: { redirect: "error" },
                request: ({ client, headers }) => client.signOutBearer({ headers }),
              }),
            );
          }).pipe(
            Effect.map((result) => result.revoked),
            Effect.orElseSucceed(() => false),
          ),
        ));
      await removeSaved(current, environmentId);
      saved = null;
      override = null;
      host.log("Disconnected from the local Loopy server.");
      result = { revokeInstructions: revoked ? null : t(REVOKE_INSTRUCTIONS) };
    });
    return result;
  };

  const handleWebviewMessage = async (message: unknown) => {
    const decoded = decodeWebviewMessage(message);
    if (Option.isNone(decoded)) {
      host.log("Ignored a malformed webview message.");
      return;
    }
    if (!allowedActions(view().status, saved !== null).includes(decoded.value.type)) return;
    switch (decoded.value.type) {
      case "connect":
        return connect();
      case "retry":
        return retry();
      case "disconnect":
        await disconnect();
        return;
    }
  };

  const dispose = async () => {
    if (disposed) return;
    disposed = true;
    secretSubscription?.dispose();
    listeners.clear();
    await inFlight?.catch(() => undefined);
    await closeRuntime();
  };

  function subscribeStream<A>(
    stream: Stream.Stream<A, never, Layer.Success<ReturnType<typeof makeLayer>>>,
    listener: (value: A) => void,
  ) {
    const fiber = getRuntime().runFork(
      Stream.runForEach(stream, (value) => Effect.sync(() => listener(value))),
    );
    return {
      dispose: () => {
        Effect.runFork(Fiber.interrupt(fiber));
      },
    };
  }
  const threads: ReadOnlyThreadsRuntimeAdapter = {
    subscribeConnection(listener) {
      const unsubscribe = subscribe(({ status }) => {
        const connected =
          saved &&
          status.phase !== "sign-in-required" &&
          status.phase !== "incompatible" &&
          status.phase !== "storage-error" &&
          status.phase !== "unavailable";
        listener({
          environmentId: connected ? (saved?.environmentId ?? null) : null,
          phase: connected ? (saved?.phase ?? "disconnected") : "disconnected",
          error: "detail" in status ? status.detail : null,
        });
      });
      return { dispose: unsubscribe };
    },
    subscribeShell(id, listener) {
      return subscribeStream(
        followStreamInEnvironment(
          id,
          Stream.unwrap(makeEnvironmentShellState().pipe(Effect.map(SubscriptionRef.changes))),
        ),
        (state) => listener(fromEnvironmentShellState(id, state)),
      );
    },
    subscribeThread(ref, listener) {
      return subscribeStream(
        followStreamInEnvironment(
          ref.environmentId,
          Stream.unwrap(
            makeEnvironmentThreadState(ref.threadId).pipe(Effect.map(SubscriptionRef.changes)),
          ),
        ),
        (state) => listener(fromEnvironmentThreadState(ref, state)),
      );
    },
    loadEarlierHistory(ref, options) {
      return getRuntime().runPromise(
        Effect.gen(function* () {
          const history = yield* ThreadHistoryController.ThreadHistoryController;
          return yield* history.loadEarlier(
            ref.environmentId,
            ref.threadId,
            options?.throughEntryId,
            options?.workAnchorId,
          );
        }),
      );
    },
  };
  const subscribe: LoopyConnection["subscribe"] = (listener) => {
    listeners.add(listener);
    listener(view());
    return () => listeners.delete(listener);
  };
  return {
    threads,
    access: () => access,
    async execute(environmentId, command) {
      if (
        !runtime ||
        disposed ||
        inFlight ||
        access.mode !== "write" ||
        saved?.environmentId !== environmentId ||
        view().status.phase !== "connected"
      )
        return false;
      const result = await runtime.runPromiseExit(
        Effect.gen(function* () {
          const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
          yield* registry.run(environmentId, runChatCommand(command));
        }).pipe(Effect.timeout("60 seconds")),
      );
      return Exit.isSuccess(result);
    },
    view,
    subscribe,
    start,
    connect,
    retry,
    disconnect,
    handleWebviewMessage,
    dispose,
  };
}

/**
 * The one-time credential from what the user typed: a bare pairing code, or a pairing link that
 * points at this computer's validated server. A link for any other host is refused before
 * anything is sent.
 */
export function pairingCredentialFor(input: string, httpBaseUrl: string): string | null {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) return input;
  try {
    const target = resolveRemotePairingTarget({ pairingUrl: input });
    return new URL(target.httpBaseUrl).origin === new URL(httpBaseUrl).origin
      ? target.credential
      : null;
  } catch {
    return null;
  }
}
