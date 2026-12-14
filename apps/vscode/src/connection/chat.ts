import {
  AuthOrchestrationOperateScope,
  isProviderAvailable,
  sessionGrantsScope,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { fetchEnvironmentSessionState } from "@t3tools/client-runtime/state/session";
import { makeEnvironmentServerConfigState } from "@t3tools/client-runtime/state/server";
import { followStreamInEnvironment } from "@t3tools/client-runtime/state/runtime";
import {
  startThreadTurn,
  interruptThreadTurn,
  respondToThreadApproval,
  respondToThreadUserInput,
  type StartThreadTurnInput,
  type InterruptThreadTurnInput,
  type RespondToThreadApprovalInput,
  type RespondToThreadUserInputInput,
} from "@t3tools/client-runtime/operations";
import * as Stream from "effect/Stream";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

export type ChatCommand =
  | { type: "send"; input: StartThreadTurnInput }
  | { type: "stop"; input: InterruptThreadTurnInput }
  | { type: "approve"; input: RespondToThreadApprovalInput }
  | { type: "answer"; input: RespondToThreadUserInputInput };

export const runChatCommand = Effect.fn("VSCode.chat")(function* (command: ChatCommand) {
  switch (command.type) {
    case "send":
      yield* startThreadTurn(command.input);
      return;
    case "stop":
      yield* interruptThreadTurn(command.input);
      return;
    case "approve":
      yield* respondToThreadApproval(command.input);
      return;
    case "answer":
      yield* respondToThreadUserInput(command.input);
      return;
  }
});

export function availableProviders(providers: readonly ServerProvider[]) {
  return providers
    .filter(
      (p) =>
        p.enabled &&
        p.installed &&
        isProviderAvailable(p) &&
        p.auth.status !== "unauthenticated" &&
        (p.status === "ready" || p.status === "warning"),
    )
    .map((p) => ({
      id: p.instanceId,
      name: p.displayName ?? p.instanceId,
      modes: p.supportedRuntimeModes,
      models: p.models
        .filter(
          (m) =>
            !m.subProvider ||
            !p.subProviders?.some((s) => s.name === m.subProvider && s.unavailableReason),
        )
        .map((m) => ({ id: m.slug, name: m.name, preferred: m.isDefault === true })),
    }))
    .filter((p) => p.models.length);
}
export type ChatAccess = {
  mode: "checking" | "read-only" | "unavailable" | "write";
  providers: ReturnType<typeof availableProviders>;
};
export const checking: ChatAccess = { mode: "checking", providers: [] };

export function chatAccessChanges(id: EnvironmentId) {
  return followStreamInEnvironment(
    id,
    Stream.unwrap(
      Effect.gen(function* () {
        const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
        const prepared = yield* SubscriptionRef.get(supervisor.prepared);
        if (Option.isNone(prepared)) return Stream.succeed(checking);
        const session = yield* fetchEnvironmentSessionState({
          prepared: prepared.value,
          signer: Option.none(),
        });
        if (!sessionGrantsScope(session, AuthOrchestrationOperateScope))
          return Stream.succeed<ChatAccess>({ mode: "read-only", providers: [] });
        const state = yield* makeEnvironmentServerConfigState({
          providerCatalogsOnDemand: true,
          providerStatusDeltas: true,
        });
        return SubscriptionRef.changes(state).pipe(
          Stream.map((value): ChatAccess =>
            Option.isSome(value) && value.value.source !== "cache"
              ? { mode: "write", providers: availableProviders(value.value.config.providers) }
              : checking,
          ),
        );
      }),
    ),
  ).pipe(Stream.catch(() => Stream.succeed<ChatAccess>({ mode: "unavailable", providers: [] })));
}
