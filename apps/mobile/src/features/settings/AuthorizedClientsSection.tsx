import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  CLOUD_CONNECT_SESSION_SUBJECT,
  describeAuthorizedClient,
  sortAuthorizedClients,
  sortPairingLinks,
} from "@t3tools/client-runtime/state/authorized-clients";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthClientSession,
  type EnvironmentId,
  isManagedSettingPath,
} from "@t3tools/contracts";
import type * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { m } from "../../i18n/messages";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { authEnvironment } from "../../state/auth";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";

const COMMAND_OPTIONS = { reportFailure: false } as const;
const REVOKE_OTHERS = "others";

function formatTime(time: DateTime.Utc): string {
  return new Date(time.epochMilliseconds).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** Who can connect to this environment. Hidden unless this session may see it. */
export function AuthorizedClientsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
}) {
  const canRead = useEnvironmentScope(props.environmentId, AuthAccessReadScope);
  return props.connected && canRead ? (
    <AuthorizedClients environmentId={props.environmentId} />
  ) : null;
}

function AuthorizedClients({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const canRevoke = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const access = useEnvironmentQuery(authEnvironment.accessChanges({ environmentId, input: null }));
  const revokePairingLink = useAtomCommand(authEnvironment.revokePairingLink, COMMAND_OPTIONS);
  const revokeClient = useAtomCommand(authEnvironment.revokeClient, COMMAND_OPTIONS);
  const revokeOtherClients = useAtomCommand(authEnvironment.revokeOtherClients, COMMAND_OPTIONS);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, COMMAND_OPTIONS);
  const nowMs = useNowMinuteMs();
  const [pending, setPending] = useState<string | null>(null);
  const snapshot = access.data?.type === "snapshot" ? access.data.payload : null;
  const clients = sortAuthorizedClients(snapshot?.clientSessions ?? []);
  // Devices waiting for approval are pairing links too; the app asks about those on its own.
  const links = sortPairingLinks(snapshot?.pairingLinks ?? []).filter(
    (link) => link.connectDeviceRequest === undefined && link.expiresAt.epochMilliseconds > nowMs,
  );

  const reportFailure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      title,
      thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt("An error occurred."),
    );
  };

  const confirmRevoke = (request: {
    readonly key: string;
    readonly title: string;
    readonly message: string;
    readonly failure: string;
    /** The revoked access belongs to a device signed in to the linked Loopy Connect account. */
    readonly connectDevice: boolean;
    readonly revoke: () => Promise<AtomCommandResult<unknown, unknown>>;
  }) => {
    const run = async (requireApproval: boolean) => {
      // Permission can change while the question is on screen.
      if (!readEnvironmentScope(environmentId, AuthAccessWriteScope)) return;
      setPending(request.key);
      const approval = requireApproval
        ? await updateSettings({
            environmentId,
            input: { patch: { requireConnectDeviceApproval: true } },
          })
        : null;
      if (approval?._tag === "Failure") reportFailure(gt("Could not save settings"), approval);
      else reportFailure(request.failure, await request.revoke());
      setPending(null);
    };
    const reconnects =
      request.connectDevice && config?.settings.requireConnectDeviceApproval === false;
    // Hosts without device approval omit the list, and turning the setting on there does nothing.
    const offersApproval =
      reconnects &&
      snapshot?.connectDevices !== undefined &&
      !isManagedSettingPath(config?.managedPolicy, "requireConnectDeviceApproval");
    Dialog.alert(
      request.title,
      reconnects
        ? gt(
            "Approval for new devices is off, so a revoked device signed in to your Loopy Connect account can connect again on its own.",
          )
        : request.message,
      [
        { text: gt("Cancel"), style: "cancel" },
        ...(offersApproval
          ? [{ text: gt("Require approval and revoke"), onPress: () => void run(true) }]
          : []),
        { text: gt("Revoke"), style: "destructive", onPress: () => void run(false) },
      ],
    );
  };

  const isConnectDevice = (client: AuthClientSession) =>
    client.subject === CLOUD_CONNECT_SESSION_SUBJECT;
  const others = clients.filter((client) => !client.current);

  const rows = [
    ...links.map((link) => {
      const name = link.label ?? gt("Pairing link");
      return {
        key: `link:${link.id}`,
        name,
        details: [gt("Expires {date}", { date: formatTime(link.expiresAt) })],
        current: false,
        confirm: {
          title: gt("Revoke {name}?", { name }),
          message: gt("Nobody can use this link to connect anymore."),
          failure: gt("Could not revoke pairing link"),
          connectDevice: false,
          revoke: () => revokePairingLink({ environmentId, input: { id: link.id } }),
        },
      };
    }),
    ...clients.map((session) => {
      const { name, details } = describeAuthorizedClient(session);
      return {
        key: `client:${session.sessionId}`,
        name,
        details: [
          details,
          session.current || session.connected
            ? gt("Connected")
            : session.lastConnectedAt
              ? gt("Last connected at {time}", { time: formatTime(session.lastConnectedAt) })
              : gt("Not connected yet."),
        ].filter((line) => line !== ""),
        current: session.current,
        confirm: {
          title: gt("Revoke {name}?", { name }),
          message: isConnectDevice(session)
            ? gt("The device has to be approved here before it can connect again.")
            : gt("This client will need a new pairing link before reconnecting."),
          failure: gt("Could not revoke client access"),
          connectDevice: isConnectDevice(session),
          revoke: () => revokeClient({ environmentId, input: { sessionId: session.sessionId } }),
        },
      };
    }),
  ];

  return (
    <SettingsSection
      title={gt("Authorized clients")}
      {...(canRevoke
        ? {}
        : { footer: gt("This connection can see authorized clients but cannot revoke them.") })}
    >
      {access.error ? (
        <Text selectable className="p-4 text-sm text-danger-foreground">
          {access.error}
        </Text>
      ) : rows.length === 0 ? (
        <Text className="p-4 text-base text-foreground-muted">
          {snapshot ? gt("No pairing links or client sessions.") : gt("Loading…")}
        </Text>
      ) : null}
      {rows.map((row, index) => (
        <AccessRow
          key={row.key}
          name={row.name}
          details={row.details}
          current={row.current}
          separated={index > 0}
          action={
            // Revoking this device would cut off this page; the server refuses it too.
            canRevoke && !row.current ? (
              <Button
                size="compact"
                label={gt("Revoke")}
                accessibilityLabel={gt("Revoke {name}", { name: row.name })}
                disabled={pending !== null}
                loading={pending === row.key}
                onPress={() => confirmRevoke({ key: row.key, ...row.confirm })}
              />
            ) : null
          }
        />
      ))}
      {canRevoke && others.length > 0 ? (
        <View className="border-t border-border-subtle">
          <ListActionRow
            tone="danger"
            label={gt("Revoke others")}
            disabled={pending !== null}
            loading={pending === REVOKE_OTHERS}
            onPress={() =>
              confirmRevoke({
                key: REVOKE_OTHERS,
                title: gt("Revoke all other clients?"),
                message: gt(
                  "Other paired clients will need a new pairing link before reconnecting.",
                ),
                failure: gt("Could not revoke other clients"),
                connectDevice:
                  others.some(isConnectDevice) || (snapshot?.connectDevices?.length ?? 0) > 0,
                revoke: () => revokeOtherClients({ environmentId, input: null }),
              })
            }
          />
        </View>
      ) : null}
    </SettingsSection>
  );
}

function AccessRow(props: {
  readonly name: string;
  readonly details: ReadonlyArray<string>;
  readonly current: boolean;
  readonly separated: boolean;
  readonly action: ReactNode;
}) {
  const gt = useGT();
  // Matches ListRowLayout: large text stacks the action below instead of squeezing the name.
  const stacked = useWindowDimensions().fontScale >= 1.5;
  return (
    <View
      className={cn(
        "min-h-14 gap-3 px-4 py-3",
        !stacked && "flex-row items-center",
        props.separated && "border-t border-border-subtle",
      )}
    >
      <View
        accessible
        accessibilityLabel={[props.name, props.current ? gt("This device") : null, ...props.details]
          .filter(Boolean)
          .join(", ")}
        className={cn("min-w-0 gap-1", !stacked && "flex-1")}
      >
        <Text textRole="body" className="text-foreground">
          {props.name}
        </Text>
        {props.current ? (
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            <T>This device</T>
          </Text>
        ) : null}
        {props.details.map((line) => (
          <Text key={line} textRole="footnote" className="text-foreground-muted">
            {line}
          </Text>
        ))}
      </View>
      {props.action ? <View className="shrink-0">{props.action}</View> : null}
    </View>
  );
}
