import { useGT } from "gt-react-native";
import type {
  EnvironmentId,
  ProviderInstanceMutation,
  ServerSettingsPatch,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { SettingsTarget } from "./settings-environment-filter";

/** Saves to each environment and names the ones that failed. Resolves to whether all saved. */
export function useSettingsWriter() {
  const gt = useGT();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "environment settings update",
    reportFailure: true,
  });

  return async (
    targets: readonly {
      readonly environment: Pick<SettingsTarget, "environmentId" | "label">;
    }[],
    writes: readonly {
      readonly environmentId: EnvironmentId;
      readonly patch: ServerSettingsPatch;
      readonly providerInstanceMutation?: ProviderInstanceMutation;
    }[],
  ) => {
    const outcomes = await Promise.all(
      writes.map(async ({ environmentId, ...input }) => {
        const result = await updateSettings({ environmentId, input });
        if (result._tag !== "Failure") return { saved: true, failure: null };
        if (isAtomCommandInterrupted(result)) return { saved: false, failure: null };
        const label =
          targets.find((target) => target.environment.environmentId === environmentId)?.environment
            .label ?? environmentId;
        const error = squashAtomCommandFailure(result);
        return {
          saved: false,
          failure: gt("{environment}: {error}", {
            environment: label,
            error: error instanceof Error ? error.message : String(error),
          }),
        };
      }),
    );
    const failures = outcomes.flatMap(({ failure }) => (failure === null ? [] : [failure]));
    if (failures.length > 0) {
      Dialog.alert(gt("Could not save settings"), failures.join("\n\n"));
    }
    return outcomes.every(({ saved }) => saved);
  };
}
