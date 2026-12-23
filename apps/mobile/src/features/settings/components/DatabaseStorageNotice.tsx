import { useGT } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  CLIENT_GUARDED_RPC_SCOPES,
  databaseReclaimMinutes,
  type DatabaseStorageStatus,
  type EnvironmentId,
  WS_METHODS,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentsWithScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { SettingsTarget } from "../settings-environment-filter";
import { ListActionRow as SettingsActionRow } from "../../../components/ui/ListActionRow";
import { SettingsSection } from "./SettingsSection";

const formatGiB = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);

/** Offers to reclaim the space on every machine whose database still holds at least 1 GiB of freed pages. */
export function DatabaseStorageNotice({
  targets,
}: {
  readonly targets: readonly SettingsTarget[];
}) {
  const gt = useGT();
  const recommendations = useAtomValue(
    serverEnvironment.databaseCompactionRecommendations(
      JSON.stringify(targets.map((target) => target.environmentId)),
    ),
  );
  const permitted = useEnvironmentsWithScope(
    targets,
    CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.serverReclaimDatabaseSpace],
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const updatePreferences = useAtomCommand(saveMobilePreferences);
  const dismissed = AsyncResult.isSuccess(preferences)
    ? (preferences.value.dismissedDatabaseStorageNotices ?? [])
    : [];
  const visible = recommendations
    .filter((recommendation) => !dismissed.includes(recommendation.environmentId))
    .map(({ environmentId, status }) => ({
      environmentId,
      status,
      label: targets.find((target) => target.environmentId === environmentId)?.label ?? "",
      reclaimable: status.canReclaim === true && permitted.has(environmentId),
    }));
  if (visible.length === 0) return null;
  return (
    <SettingsSection
      title={gt("Reclaim database space")}
      footer={
        visible.every(({ reclaimable }) => reclaimable)
          ? gt("These databases still hold space freed by history cleanup.")
          : gt(
              "These databases still hold space freed by history cleanup. Run the command on each machine to reclaim it. It restarts the background service. Quit the desktop app first if it hosts the environment.",
            )
      }
    >
      {visible.map(({ environmentId, status, label, reclaimable }) =>
        reclaimable ? (
          <ReclaimRow
            key={environmentId}
            environmentId={environmentId}
            label={label}
            status={status}
          />
        ) : (
          <SettingsActionRow
            key={environmentId}
            icon="doc.on.doc"
            label={label}
            description={status.compactCommand}
            detail={gt("{size} GiB", { size: formatGiB(status.reclaimableBytes) })}
            onPress={() => copyTextWithHaptic(status.compactCommand, { target: "command" })}
          />
        ),
      )}
      <SettingsActionRow
        icon="xmark"
        label={gt("Dismiss")}
        onPress={() => {
          void updatePreferences({
            transform: (current) => ({
              dismissedDatabaseStorageNotices: [
                ...new Set([
                  ...(current.dismissedDatabaseStorageNotices ?? []),
                  ...visible.map((recommendation) => recommendation.environmentId),
                ]),
              ],
            }),
          });
        }}
      />
    </SettingsSection>
  );
}

function ReclaimRow(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly status: DatabaseStorageStatus;
}) {
  const { environmentId, label, status } = props;
  const gt = useGT();
  const reclaim = useAtomCommand(serverEnvironment.reclaimDatabaseSpace);
  const [requested, setRequested] = useState(false);
  // A failed repair reports back after the restart, which ends the wait.
  const restarting = requested && status.reclaimFailure === undefined;
  const minutes = databaseReclaimMinutes(status);
  const amount = gt("{size} GiB", { size: formatGiB(status.reclaimableBytes) });
  const start = async () => {
    setRequested(true);
    const result = await reclaim({ environmentId, input: {} });
    if (result._tag === "Success") return;
    setRequested(false);
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    Dialog.alert(
      gt("Could not reclaim space on {environment}", { environment: label }),
      error instanceof Error ? error.message : gt("An error occurred."),
    );
  };
  return (
    <SettingsActionRow
      icon="arrow.clockwise"
      label={label}
      description={
        restarting
          ? gt("Restarting…")
          : status.reclaimFailure === undefined
            ? gt("Restarts Loopy there. It will be offline for about {minutes} min.", { minutes })
            : gt("The last attempt failed: {reason}", { reason: status.reclaimFailure })
      }
      detail={amount}
      loading={restarting}
      onPress={() =>
        Dialog.confirm({
          title: gt("Reclaim {amount} on {environment}?", { amount, environment: label }),
          message: gt(
            "Loopy on {environment} stops, rebuilds its database, and starts again. It will be offline for about {minutes} min. Running agents stop when it restarts.",
            { environment: label, minutes },
          ),
          confirmText: gt("Restart and reclaim"),
          onConfirm: () => void start(),
        })
      }
    />
  );
}
