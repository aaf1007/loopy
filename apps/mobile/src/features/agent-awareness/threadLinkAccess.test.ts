import { EnvironmentRegistry, EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

const ref = { environmentId: "host", threadId: "task" };
const read = { authenticated: true, permissions: ["orchestration:read"] };
const titles = { task: "Same name" };

const makeHost = Effect.gen(function* () {
  const permission = vi.fn(async () => read);
  const lookup = vi.fn<() => Promise<Record<string, string>>>(async () => titles);
  const session = Atom.make(() => Effect.promise(permission)).pipe(Atom.swr({ staleTime: 30_000 }));
  const threads = Atom.make(() => Effect.promise(lookup));
  const state = yield* SubscriptionRef.make({ phase: "connected", desired: true } as {
    phase: string;
    desired?: boolean;
  });
  const retry = vi.fn();
  const retryNow = Effect.sync(retry).pipe(
    Effect.andThen(SubscriptionRef.set(state, { phase: "connected" })),
  );
  const socket = yield* SubscriptionRef.make(Option.some({}));
  return {
    permission,
    lookup,
    session,
    threads,
    state,
    socket,
    retry,
    supervisor: {
      state,
      retryNow,
      session: socket,
    } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"],
  };
});

const hosts = new Map<string, Effect.Success<typeof makeHost>>();
const run: EnvironmentRegistry.EnvironmentRegistry["Service"]["run"] = (
  environmentId,
  operation,
) => {
  const host = hosts.get(environmentId);
  return host
    ? Effect.provideService(operation, EnvironmentSupervisor.EnvironmentSupervisor, host.supervisor)
    : Effect.fail(new EnvironmentRegistry.EnvironmentNotRegisteredError({ environmentId }));
};
const runtime = Atom.runtime(
  Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
    run,
  } as EnvironmentRegistry.EnvironmentRegistry["Service"]),
);
const registry = AtomRegistry.make();
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: runtime }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: registry }));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: (id: string) => hosts.get(id)!.session },
}));
vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: {
    threadTitles: ({ environmentId }: { environmentId: string }) =>
      hosts.get(environmentId)!.threads,
  },
}));
const { confirmThreadLink } = await import("./threadLinkAccess");

const setup = Effect.gen(function* () {
  registry.reset();
  hosts.clear();
  const host = yield* makeHost;
  hosts.set(ref.environmentId, host);
  hosts.set("other", yield* makeHost);
  return host;
});

const check = (target: unknown = ref) =>
  Effect.promise((signal) => confirmThreadLink(target, signal));

it.effect.each(["offline", "removed", "revoked", "deleted", "failed"] as const)(
  "rejects a stale link after a successful open (%s), even with a same-name task on another host",
  (reason) =>
    Effect.gen(function* () {
      const host = yield* setup;
      yield* AtomRegistry.mount(registry, host.session);
      yield* AtomRegistry.mount(registry, host.threads);
      expect(yield* check()).toBe(true);
      if (reason === "offline") yield* SubscriptionRef.set(host.state, { phase: "offline" });
      if (reason === "removed") hosts.delete(ref.environmentId);
      if (reason === "revoked") host.permission.mockResolvedValue({ ...read, permissions: [] });
      if (reason === "deleted") host.lookup.mockResolvedValue({ other: titles.task });
      if (reason === "failed") host.lookup.mockRejectedValue(new Error("disconnected"));
      expect(yield* check()).toBe(false);
    }),
);

it.effect("does not share permission evidence from a request that predates the tap", () =>
  Effect.gen(function* () {
    const host = yield* setup;
    const prior = Promise.withResolvers<typeof read>();
    host.permission
      .mockReturnValueOnce(prior.promise)
      .mockResolvedValue({ ...read, permissions: [] });
    yield* AtomRegistry.mount(registry, host.session);
    const opening = confirmThreadLink(ref, yield* Effect.abortSignal);
    prior.resolve(read);
    expect(yield* Effect.promise(() => opening)).toBe(false);
  }),
);

it.effect("tries once during reconnect backoff and still checks the host permissions", () =>
  Effect.gen(function* () {
    const host = yield* setup;
    yield* SubscriptionRef.set(host.state, { phase: "backoff", desired: true });
    expect(yield* check()).toBe(true);
    expect(host.retry).toHaveBeenCalledTimes(1);
    expect(host.lookup).toHaveBeenCalledTimes(1);
    yield* SubscriptionRef.set(host.state, { phase: "backoff", desired: true });
    host.permission.mockResolvedValue({ ...read, permissions: [] });
    expect(yield* check()).toBe(false);
    expect(host.retry).toHaveBeenCalledTimes(2);
  }),
);

it.effect.each(["blocked", "offline", "available"] as const)(
  "never retries a link to a %s host",
  (phase) =>
    Effect.gen(function* () {
      const host = yield* setup;
      yield* SubscriptionRef.set(host.state, { phase, desired: phase !== "available" });
      expect(yield* check()).toBe(false);
      expect(host.retry).not.toHaveBeenCalled();
      expect(host.lookup).not.toHaveBeenCalled();
    }),
);

it.effect("waits for the first connection and rejects ambiguous ids", () =>
  Effect.gen(function* () {
    const host = yield* setup;
    yield* SubscriptionRef.set(host.state, { phase: "connecting" });
    const opening = confirmThreadLink(ref, yield* Effect.abortSignal);
    yield* SubscriptionRef.set(host.state, { phase: "connected" });
    expect(yield* Effect.promise(() => opening)).toBe(true);
    expect(yield* check({ ...ref, threadId: "constructor" })).toBe(false);
    expect(yield* check({ ...ref, environmentId: " host " })).toBe(false);
    expect(yield* check({ threadId: "task" })).toBe(false);
  }),
);

it.effect.each(["removed", "replaced", "aborted", "offline", "revoked"] as const)(
  "drops a late answer when %s",
  (reason) =>
    Effect.gen(function* () {
      const host = yield* setup;
      const started = Promise.withResolvers<void>();
      const result = Promise.withResolvers<Record<string, string>>();
      host.lookup.mockImplementation(() => {
        started.resolve();
        return result.promise;
      });
      const screen = yield* Scope.fork(yield* Effect.scope);
      const opening = confirmThreadLink(ref, yield* Scope.provide(Effect.abortSignal, screen));
      yield* Effect.promise(() => started.promise);
      if (reason === "removed") hosts.clear();
      if (reason === "replaced") yield* SubscriptionRef.set(host.socket, Option.some({}));
      if (reason === "aborted") yield* Scope.close(screen, Exit.void);
      if (reason === "offline") yield* SubscriptionRef.set(host.state, { phase: "offline" });
      if (reason === "revoked") {
        host.permission.mockResolvedValue({ ...read, permissions: [] });
        registry.refresh(host.session);
        yield* AtomRegistry.getResult(registry, host.session, { suspendOnWaiting: true });
      }
      result.resolve(titles);
      expect(yield* Effect.promise(() => opening)).toBe(false);
    }),
);
