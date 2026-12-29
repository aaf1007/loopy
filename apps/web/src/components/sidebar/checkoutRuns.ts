import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { BotCheckoutStatus, RunId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { environmentShell } from "~/state/shell";

export type CheckoutRuns = ReadonlyMap<
  string,
  { readonly runId: RunId; readonly status: BotCheckoutStatus }
>;

export type RunCompletion = "done" | "complete" | "working" | "failed" | "stale" | "unavailable";

const NO_CHECKOUT_RUNS = Atom.make<CheckoutRuns>(new Map()).pipe(
  Atom.withLabel("web-checkout-runs:none"),
);

// The Bots section already holds this directory open. These gates include all of useBots', so
// reading it here never opens a feed that section would not.
const checkoutRunsAtom = Atom.make((get) => {
  const runs = new Map<string, { runId: RunId; status: BotCheckoutStatus }>();
  for (const [environmentId, { environment }] of get(environmentPresentations.serverConfigsAtom)) {
    if (
      !environment.capabilities.bots ||
      !environment.capabilities.privateFixes ||
      get(environmentShell.statusAtom(environmentId)) !== "live" ||
      !get(serverEnvironment.privateFixAction.permissionAtom(environmentId))
    )
      continue;
    const directory = get(serverEnvironment.botsSubscribe({ environmentId, input: {} }));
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
}).pipe(Atom.withLabel("web-checkout-runs"));

export function useCheckoutRuns(needed: boolean): CheckoutRuns {
  return useAtomValue(needed ? checkoutRunsAtom : NO_CHECKOUT_RUNS);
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
