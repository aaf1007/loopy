import { EnvironmentRegistry, EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  ScopedThreadRef,
  sessionGrantsScope,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentSession } from "../../state/session";

const isThreadRef = Schema.is(ScopedThreadRef);

const checkThread = createEnvironmentCommand(connectionAtomRuntime, {
  label: "mobile:check-thread-link",
  execute: Effect.fn("checkThreadLink")(function* (threadId: ThreadId, registry, environmentId) {
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    const initial = yield* SubscriptionRef.get(supervisor.state);
    const retry = initial.desired && initial.phase === "backoff";
    if (retry) yield* supervisor.retryNow;
    const state = yield* SubscriptionRef.changes(supervisor.state).pipe(
      Stream.filter((state) => state.phase !== "connecting" && (!retry || state !== initial)),
      Stream.runHead,
    );
    if (Option.isNone(state) || state.value.phase !== "connected") return false;
    const transport = yield* SubscriptionRef.get(supervisor.session);
    if (Option.isNone(transport)) return false;

    // A socket retains its original scopes. Refresh HTTP permissions and ask the host
    // for this exact id, even if another reader already has a lookup in flight.
    const session = environmentSession.sessionStateAtom(environmentId);
    const titles = orchestrationEnvironment.threadTitles({
      environmentId,
      input: { threadIds: [threadId] },
    });
    registry.refresh(session);
    registry.refresh(titles);
    yield* AtomRegistry.mount(registry, session);
    yield* AtomRegistry.mount(registry, titles);
    yield* Effect.all(
      [
        AtomRegistry.getResult(registry, session, { suspendOnWaiting: true }),
        AtomRegistry.getResult(registry, titles, { suspendOnWaiting: true }),
      ],
      { concurrency: "unbounded" },
    );

    const environments = yield* EnvironmentRegistry.EnvironmentRegistry;
    const current = yield* environments.run(
      environmentId,
      EnvironmentSupervisor.EnvironmentSupervisor,
    );
    const active = yield* SubscriptionRef.get(current.session);
    if (current !== supervisor || Option.isNone(active) || active.value !== transport.value)
      return false;
    if ((yield* SubscriptionRef.get(current.state)).phase !== "connected") return false;

    // Either answer can change while the other is pending.
    const grant = registry.get(session);
    const threads = registry.get(titles);
    return (
      grant._tag === "Success" &&
      !grant.waiting &&
      sessionGrantsScope(grant.value, AuthOrchestrationReadScope) &&
      threads._tag === "Success" &&
      !threads.waiting &&
      Object.hasOwn(threads.value, threadId)
    );
  }, Effect.scoped),
});

export async function confirmThreadLink(params: unknown, signal: AbortSignal): Promise<boolean> {
  if (!isThreadRef(params)) return false;
  const { environmentId, threadId } = params;
  if (environmentId.trim() !== environmentId || threadId.trim() !== threadId) return false;
  const result = await Effect.runPromiseExit(
    checkThread
      .run(appAtomRegistry, { environmentId, input: threadId })
      .pipe(Effect.timeout("15 seconds")),
    { signal },
  );
  return Exit.isSuccess(result) && result.value;
}
