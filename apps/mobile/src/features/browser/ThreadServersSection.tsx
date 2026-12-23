import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthPreviewOperateScope,
  type DiscoveredLocalServer,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { m } from "../../i18n/messages";
import { useEnvironmentPreviewTunnelOff, useEnvironmentServerConfig } from "../../state/entities";
import { addOpenedBrowserTab, previewEnvironment } from "../../state/preview";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { loopbackUrlForDevice } from "./browserTabs";

const serverKey = (server: DiscoveredLocalServer) => `${server.pid}:${server.port}`;

/** Dev servers the thread's terminals and agent started; nothing while none run. */
export function ThreadServersSection(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onOpenOnDevice: (url: string) => void;
  readonly onOpenTab: (tabId: string) => void;
}) {
  const gt = useGT();
  const { environmentId, threadId } = props;
  const servers = useEnvironmentQuery(
    previewEnvironment.discoveredServers({ environmentId, input: {} }),
  ).data?.servers.filter(
    (server) => server.terminal?.threadId === threadId || server.agent?.threadId === threadId,
  );
  const capabilities = useEnvironmentServerConfig(environmentId)?.environment.capabilities;
  const tunnelOff = useEnvironmentPreviewTunnelOff(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthPreviewOperateScope);
  const canOpenTab = canOperate && capabilities?.serverBrowser === true;
  const canStop =
    useAtomValue(previewEnvironment.stopLocalServer.permissionAtom(environmentId)) &&
    capabilities?.localServerStop === true;
  const open = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const stop = useAtomCommand(previewEnvironment.stopLocalServer, { reportFailure: false });
  const [busyKey, setBusyKey] = useState<string | null>(null);

  if (!servers?.length) return null;

  const openTab = async (server: DiscoveredLocalServer) => {
    setBusyKey(serverKey(server));
    const result = await open({
      environmentId,
      input: { threadId, url: server.url, runtime: "server" },
    });
    setBusyKey(null);
    if (result._tag === "Success") {
      addOpenedBrowserTab({ environmentId, threadId }, result.value);
      props.onOpenTab(result.value.tabId);
    } else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt("Unable to open preview"),
        errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt("Try again."),
      );
    }
  };

  const stopServer = async (server: DiscoveredLocalServer, pid: number) => {
    setBusyKey(serverKey(server));
    const result = await stop({ environmentId, input: { pid, port: server.port } });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt("Could not stop server"),
        errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt("Try again."),
      );
    }
  };

  return (
    <ListSection title={gt("Servers", { $context: "thread details section: running dev servers" })}>
      {servers.map((server) => {
        const key = serverKey(server);
        const { pid } = server;
        const deviceUrl = tunnelOff ? null : loopbackUrlForDevice(server.url);
        const actions = [
          ...(deviceUrl
            ? [{ id: "device", title: gt("Open on this device"), image: "iphone" }]
            : []),
          ...(canOpenTab
            ? [{ id: "tab", title: gt("Open in the thread's browser"), image: "globe" }]
            : []),
          ...(canStop && pid !== null
            ? [
                {
                  id: "stop",
                  title: gt("Stop server"),
                  image: "stop.fill",
                  attributes: { destructive: true },
                },
              ]
            : []),
        ];
        const run = (action: string | undefined) => {
          if (busyKey !== null) return;
          if (action === "device" && deviceUrl) props.onOpenOnDevice(deviceUrl);
          else if (action === "tab") void openTab(server);
          else if (action === "stop" && pid !== null) void stopServer(server, pid);
        };
        const primary = actions.find((action) => action.id !== "stop")?.id;
        return (
          <Menu
            key={key}
            shouldOpenOnLongPress
            title={`localhost:${server.port}`}
            actions={actions}
            onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
          >
            <ListRow
              icon="globe"
              label={`localhost:${server.port}`}
              description={[
                server.terminal === null
                  ? gt("Agent", { $context: "who started a dev server" })
                  : gt("Terminal", { $context: "who started a dev server" }),
                server.processName,
              ]
                .filter(Boolean)
                .join(" · ")}
              disabled={busyKey === key || primary === undefined}
              onPress={() => run(primary)}
            />
          </Menu>
        );
      })}
    </ListSection>
  );
}
