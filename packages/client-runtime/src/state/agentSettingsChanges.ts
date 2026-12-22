import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Settings agents changed on an environment, until someone undoes or keeps them. */
export function createAgentSettingsChangeAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  // Undo and Keep share a queue, so a double click can't race two answers to one change.
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
  };
  return {
    pending: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:agent-settings-changes:pending",
      tag: WS_METHODS.agentSettingsChangesSubscribe,
    }),
    undo: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-settings-changes:undo",
      tag: WS_METHODS.agentSettingsChangesUndo,
      scheduler,
      concurrency,
    }),
    keep: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agent-settings-changes:keep",
      tag: WS_METHODS.agentSettingsChangesKeep,
      scheduler,
      concurrency,
    }),
  };
}
