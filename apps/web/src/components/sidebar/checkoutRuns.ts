import { useAtomValue } from "@effect/atom-react";
import {
  createCheckoutRunsAtom,
  NO_CHECKOUT_RUNS,
  type CheckoutRuns,
} from "@t3tools/client-runtime/state/checkout-runs";

import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { environmentShell } from "~/state/shell";

const checkoutRunsAtom = createCheckoutRunsAtom({
  serverConfigsAtom: environmentPresentations.serverConfigsAtom,
  statusAtom: environmentShell.statusAtom,
  server: serverEnvironment,
});

export function useCheckoutRuns(needed: boolean): CheckoutRuns {
  return useAtomValue(needed ? checkoutRunsAtom : NO_CHECKOUT_RUNS);
}
