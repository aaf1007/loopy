import { useAtomValue } from "@effect/atom-react";
import {
  supportsBotConnectors,
  type BotConnectorSummary,
  type BotDocument,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { AppHeader } from "./AppHeader";
import type { AppId } from "./AppMark";
import { MessengerSwitch } from "./MessengerSwitch";
import { useBotWrite } from "./useBots";

type Props = {
  app: { id: AppId; name: string; tip: string };
  profile: BotDocument | null;
  failed: boolean;
  environmentId: EnvironmentId;
  servers: readonly BotConnectorSummary[];
  host: string;
  add: () => void;
  back: () => void;
};
export function AppToolAccess({
  app,
  profile,
  failed,
  environmentId,
  servers,
  host,
  add,
  back,
}: Props) {
  const gt = useGT();
  const [selected, select] = useState<string | null>(null);
  const saved = (server: BotConnectorSummary) =>
    profile?.grants.some((grant) => grant.id === server.id && grant.revision === server.revision);
  const current =
    selected === null
      ? (servers.find(saved) ?? servers[0])
      : servers.find((server) => server.id === selected);
  const query = useEnvironmentQuery(
    current
      ? serverEnvironment.botsGetConnector({ environmentId, input: { id: current.id } })
      : null,
  );
  const server =
    current &&
    !query.error &&
    query.isSuccess &&
    query.data?.id === current.id &&
    query.data.revision === current.revision &&
    query.data.app === app.id
      ? query.data
      : null;
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const provider = providers?.find(
    (entry) => entry.instanceId === profile?.modelSelection?.instanceId,
  );
  const unsupported = !!profile?.modelSelection && !supportsBotConnectors(provider?.driver);
  const write = useBotWrite(environmentId);
  const [draft, setDraft] = useState<{
    id: string;
    revision: number;
    tools: readonly string[];
  } | null>(null);
  const grant = profile?.grants.find((entry) => entry.id === server?.id);
  const allowed = grant && grant.revision === server?.revision ? grant.tools : [];
  const tools =
    draft && draft.id === server?.id && draft.revision === server.revision ? draft.tools : allowed;
  const changed =
    (!!grant && grant.revision !== server?.revision) ||
    tools.length !== allowed.length ||
    tools.some((name) => !allowed.includes(name));
  async function apply() {
    if (!profile || !server || !changed) return;
    const result = await write.save({
      type: "appTools",
      id: profile.id,
      revision: profile.revision,
      connector: { id: server.id, revision: server.revision },
      tools,
    });
    if (result) back();
  }
  return (
    <DialogPopup variant="messenger" data-chat-settings data-app-access>
      <DialogTitle>{gt("App access")}</DialogTitle>
      <div className="messenger-dialog-body">
        <div className="flex flex-col gap-3">
          <AppHeader {...app} />
          <div className="messenger-field wrap-anywhere">
            {!current
              ? gt("MCP servers")
              : current.type === "stdio"
                ? gt("Local command")
                : gt("Streamable HTTP")}{" "}
            · {host}
            <Menu>
              <MenuTrigger
                disabled={write.saving}
                render={
                  <button
                    type="button"
                    className="messenger-list-item mt-1.5 min-h-10 bg-(--chat-field)"
                  />
                }
              >
                <span className="min-w-0 flex-1 wrap-anywhere">
                  {current?.name ?? gt("Not connected")}
                </span>
                <ChevronDownIcon size={14} className="text-(--chat-sub)" />
              </MenuTrigger>
              <MenuPopup align="start">
                {servers.map((server) => (
                  <MenuItem
                    key={server.id}
                    onClick={() => {
                      select(server.id);
                      setDraft(null);
                      write.reset();
                    }}
                  >
                    {server.name}
                    {saved(server) && <CheckIcon size={14} />}
                  </MenuItem>
                ))}
                <MenuSeparator />
                <MenuItem onClick={add}>{gt("Add MCP server")}</MenuItem>
              </MenuPopup>
            </Menu>
          </div>
          {profile && server ? (
            <div>
              <p className="mt-0.75 mb-1.75 px-2.5 text-xs font-semibold text-(--chat-faint)">
                {gt("Permissions for {name}", { name: profile.name })}
              </p>
              <div className="profile-card divide-y divide-(--chat-line)">
                {server.tools.map(({ name, description }) => (
                  <div key={name}>
                    <MessengerSwitch
                      label={name}
                      detail={description}
                      checked={tools.includes(name)}
                      disabled={
                        write.saving ||
                        (!tools.includes(name) && (unsupported || tools.length >= 128))
                      }
                      change={(on) =>
                        setDraft({
                          id: server.id,
                          revision: server.revision,
                          tools: on ? [...tools, name] : tools.filter((tool) => tool !== name),
                        })
                      }
                    />
                  </div>
                ))}
                {!server.tools.length && (
                  <p className="messenger-note">{gt("No tools available")}</p>
                )}
              </div>
            </div>
          ) : null}
          <p className="messenger-note" role="status">
            {write.error ||
              (failed || query.error || !current
                ? gt("Bot settings are unavailable on this host.")
                : !profile || !server
                  ? gt("Loading…")
                  : unsupported
                    ? gt("Choose Codex or Claude Code to use this bot’s tools.")
                    : gt(
                        "This changes access for {name} only. Enabled tools may run without further approval.",
                        { name: profile.name },
                      ))}
          </p>
          <div className="messenger-actions -mt-3">
            <button type="button" disabled={write.saving} onClick={back}>
              {gt("Back")}
            </button>
            <button
              type="button"
              disabled={!profile || !server || write.saving || !changed}
              className="messenger-solid"
              onClick={() => void apply()}
            >
              {grant && profile && !tools.length
                ? gt("Remove {source} for {name}", { source: app.name, name: profile.name })
                : gt("Save access")}
            </button>
          </div>
        </div>
      </div>
    </DialogPopup>
  );
}
