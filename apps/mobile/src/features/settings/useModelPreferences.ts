import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ServerSettings, ServerSettingsPatch } from "@t3tools/contracts";
import {
  applyServerSettingsPatch,
  modelPreferencesMigrationPatch,
  resolveModelPreferences,
} from "@t3tools/shared/serverSettings";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

type ModelPreferencesPatch = Pick<
  ServerSettingsPatch,
  "setModelFavorites" | "setModelsHidden" | "setProviderModelOrder"
>;

/**
 * One environment's model favorites, visibility and order, and how to change them. Edits show at
 * once and stack, so a second move made before the first is saved builds on it.
 */
export function useModelPreferences(environmentId: EnvironmentId) {
  const gt = useGT();
  const settingsAtom = serverEnvironment.settingsValueAtom(environmentId);
  const settings = useAtomValue(settingsAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(serverEnvironment.updateSettings, "model preferences update");
  const [pending, setPending] = useState<ReadonlyArray<ServerSettingsPatch>>([]);
  // The reply can arrive before the config stream reports the change; it stands in until then.
  // A server too old for an edit replies without it, so the edit does not appear to have worked.
  const [reply, setReply] = useState<{
    readonly over: ServerSettings | null;
    readonly settings: ServerSettings;
  } | null>(null);

  if (settings === null) return null;
  const legacy = AsyncResult.isSuccess(preferences)
    ? { favorites: preferences.value.modelFavorites ?? [] }
    : null;
  const current = pending.reduce(
    applyServerSettingsPatch,
    reply?.over === settings ? reply.settings : settings,
  );

  const edit = async (change: ModelPreferencesPatch) => {
    // The first edit of a favorite must carry the ones this phone saved before the server kept them.
    const patch = { ...(legacy && modelPreferencesMigrationPatch(settings, legacy)), ...change };
    setPending((edits) => [...edits, patch]);
    const result = await save({ environmentId, input: { patch } });
    setPending((edits) => edits.filter((candidate) => candidate !== patch));
    if (AsyncResult.isSuccess(result)) {
      setReply({ over: appAtomRegistry.get(settingsAtom), settings: result.value });
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt("Could not save settings"),
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  return {
    ...resolveModelPreferences(current, legacy ?? {}),
    favoritesLoaded: settings.favorites !== null || legacy !== null,
    edit,
  };
}
