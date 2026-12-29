import type { BotCheckoutStatus, EnvironmentId, RunId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { EnvironmentServerConfig } from "../connection/presentation.ts";
import { scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { createServerEnvironmentAtoms } from "./server.ts";
import type { EnvironmentShellStatus } from "./shell.ts";

export type CheckoutRuns = ReadonlyMap<
  string,
  { readonly runId: RunId; readonly status: BotCheckoutStatus }
>;

export type RunCompletion = "done" | "complete" | "working" | "failed" | "stale" | "unavailable";

export const NO_CHECKOUT_RUNS = Atom.make<CheckoutRuns>(new Map()).pipe(
  Atom.withLabel("checkout-runs:none"),
);

type Server = ReturnType<typeof createServerEnvironmentAtoms>;

// Both lists already observe the bot directory. Keep the run check on that
// stream so a long thread list never opens a feed per checkout.
export function createCheckoutRunsAtom({
  serverConfigsAtom,
  statusAtom,
  server,
}: {
  readonly serverConfigsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentServerConfig>>;
  readonly statusAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellStatus>;
  readonly server: Pick<Server, "privateFixAction" | "botsSubscribe">;
}) {
  return Atom.make((get) => {
    const runs = new Map<string, { runId: RunId; status: BotCheckoutStatus }>();
    for (const [environmentId, { environment }] of get(serverConfigsAtom)) {
      if (
        !environment.capabilities.bots ||
        !environment.capabilities.privateFixes ||
        get(statusAtom(environmentId)) !== "live" ||
        !get(server.privateFixAction.permissionAtom(environmentId))
      )
        continue;
      const directory = get(server.botsSubscribe({ environmentId, input: {} }));
      if (directory._tag !== "Success") continue;
      for (const { enabled, checkout } of directory.value.bots) {
        if (!enabled || !checkout?.run) continue;
        const { threadId, runId } = checkout.run;
        runs.set(scopedThreadKey(scopeThreadRef(environmentId, threadId)), {
          runId,
          status: checkout.status,
        });
      }
    }
    return runs;
  }).pipe(Atom.withLabel("checkout-runs"));
}

/**
 * What a finished, unread run may claim. "done" is the ordinary success mark. A checkout worker
 * earns it only while the host still vouches for its checks; "complete" says the run ended and
 * nothing about them.
 */
export function resolveRunCompletion(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "latestRun" | "modelSelection">,
  runs: CheckoutRuns,
): RunCompletion {
  const checkout = runs.get(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)));
  if (checkout && checkout.runId === thread.latestRun?.runId) {
    const { status } = checkout;
    if (typeof status === "object") return "done";
    return status === "working" ||
      status === "failed" ||
      status === "stale" ||
      status === "unavailable"
      ? status
      : "complete";
  }
  // The host runs every checkout worker on this Replay model, which only plays back a transcript.
  const { instanceId, model } = thread.modelSelection;
  return instanceId === "devReplay" && model === "checkout" ? "complete" : "done";
}
