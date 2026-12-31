import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  BotConnection,
  BotConnectorApp,
  type BotConnector,
  type BotTool,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useSecretSources } from "../settings/SecretSourceInput";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { connectorAppNames } from "./connectorApps";
import { useBotWrite } from "./useBots";

type Slot = BotConnection["secrets"][number];
const isConnectorApp = Schema.is(BotConnectorApp);
const parseConnection = Schema.decodeUnknownOption(BotConnection);

export function ConnectorEditor({
  environmentId,
  host,
  connector,
  initialApp,
  cancel,
  saved,
}: {
  environmentId: EnvironmentId;
  host: string;
  connector: BotConnector | null;
  initialApp?: BotConnectorApp | undefined;
  cancel: () => void;
  saved: (id: string) => void;
}) {
  const gt = useGT();
  const sources = useSecretSources(environmentId);
  const grouped =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botConnectorApps;
  const [app, setApp] = useState<BotConnectorApp | null>(connector?.app ?? initialApp ?? null);
  const [name, setName] = useState(
    connector?.name ?? (initialApp ? connectorAppNames[initialApp] : ""),
  );
  const initial = connector?.connection;
  const [type, setType] = useState<BotConnection["type"]>(
    initial?.type ?? (initialApp ? "http" : "stdio"),
  );
  const [command, setCommand] = useState(initial?.type === "stdio" ? initial.command : "");
  const [args, setArgs] = useState(initial?.type === "stdio" ? initial.args.join("\n") : "");
  const [url, setUrl] = useState(initial?.type === "http" ? initial.url : "");
  const nextKey = useRef(initial?.secrets.length ?? 0);
  const [secrets, setSecrets] = useState(() =>
    (initial?.secrets ?? []).map((slot, id) => ({ ...slot, id })),
  );
  const [allowCommand, setAllowCommand] = useState(false);
  const [tools, setTools] = useState<readonly BotTool[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const write = useBotWrite(environmentId);
  const test = useAtomCommand(serverEnvironment.botsTestConnector, { reportFailure: false });
  const busy = testing || write.saving;
  const local = type === "stdio";
  const connection = Option.getOrNull(
    parseConnection(
      local
        ? {
            type,
            command: command.trim(),
            args: args.split(/\r?\n/).filter((arg) => arg.length > 0),
            secrets,
          }
        : { type, url: url.trim(), secrets },
    ),
  );
  const ready = !!connection && (!local || allowCommand) && !busy;
  function reset() {
    write.reset();
    setTools(null);
    setError("");
    setAllowCommand(false);
  }
  function setSlot(index: number, patch: Partial<Slot>) {
    reset();
    setSecrets(
      secrets.map((item, position) => (position === index ? { ...item, ...patch } : item)),
    );
  }
  async function check() {
    if (!connection || !ready) return;
    setTesting(true);
    setError("");
    write.reset();
    setTools(null);
    const result = await test({ environmentId, input: { connection, allowCommand } });
    setTesting(false);
    if (result._tag === "Success") {
      setTools(result.value);
    } else {
      const cause = squashAtomCommandFailure(result);
      setError(cause instanceof Error ? cause.message : gt("Could not connect to the MCP server."));
    }
  }
  async function save() {
    if (!ready || !connection || !name.trim() || !tools) return;
    const result = await write.save({
      type: "connect",
      ...(grouped && { app }),
      name: name.trim(),
      connection,
      allowCommand,
      previous: connector ? { id: connector.id, revision: connector.revision } : null,
    });
    if (result) saved(result.id);
  }
  return (
    <>
      <h3 className="text-base font-medium">
        {connector ? gt("Edit server") : gt("Add MCP server")}
      </h3>
      <fieldset className="min-w-0 space-y-4" disabled={busy}>
        <div className="space-y-1.5">
          <Label htmlFor="bot-server-name">{gt("Server name")}</Label>
          <Input
            id="bot-server-name"
            value={name}
            maxLength={64}
            onChange={(event) => setName(event.target.value)}
            placeholder={gt("Work Jira")}
            autoComplete="off"
          />
        </div>
        {grouped && (
          <div className="space-y-1.5">
            <Label htmlFor="bot-server-app">{gt("App")}</Label>
            <Select
              value={app ?? "custom"}
              disabled={busy}
              onValueChange={(next) => {
                setApp(isConnectorApp(next) ? next : null);
              }}
            >
              <SelectTrigger id="bot-server-app" aria-label={gt("App")}>
                <SelectValue>{app ? connectorAppNames[app] : gt("Custom")}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="custom">{gt("Custom")}</SelectItem>
                {Object.entries(connectorAppNames).map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        <ToggleGroup
          aria-label={gt("Transport")}
          value={[type]}
          disabled={busy}
          onValueChange={([next]) => {
            if ((next === "stdio" || next === "http") && next !== type) {
              reset();
              setSecrets([]);
              setType(next);
            }
          }}
        >
          <ToggleGroupItem value="stdio">{gt("Local command")}</ToggleGroupItem>
          <ToggleGroupItem value="http">{gt("Streamable HTTP")}</ToggleGroupItem>
        </ToggleGroup>
        {local ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="bot-command">{gt("Command")}</Label>
              <Input
                id="bot-command"
                value={command}
                maxLength={1024}
                autoComplete="off"
                onChange={(event) => {
                  reset();
                  setCommand(event.target.value);
                }}
                font="mono"
                placeholder="/usr/local/bin/node"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-arguments">{gt("Arguments, one per line")}</Label>
              <Textarea
                id="bot-arguments"
                rows={2}
                value={args}
                autoComplete="off"
                onChange={(event) => {
                  reset();
                  setArgs(event.target.value);
                }}
                placeholder="/path/to/server.mjs"
              />
            </div>
          </>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="bot-url">{gt("Endpoint URL")}</Label>
            <Input
              id="bot-url"
              type="url"
              value={url}
              maxLength={2048}
              autoComplete="off"
              onChange={(event) => {
                reset();
                setUrl(event.target.value);
              }}
              placeholder="https://example.com/mcp"
            />
          </div>
        )}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-medium">{gt("Secret references")}</h4>
            {sources.length > 0 && (
              <Button
                size="xs"
                variant="outline"
                disabled={busy || secrets.length >= 32}
                onClick={() => {
                  const source = sources[0];
                  if (!source) return;
                  reset();
                  setSecrets([
                    ...secrets,
                    {
                      id: nextKey.current++,
                      name: !local && !secrets.length ? "Authorization" : "",
                      secret: { provider: source.id, reference: "" },
                      bearer: !local && !secrets.length,
                    },
                  ]);
                }}
              >
                <PlusIcon />
                {local ? gt("Environment variable") : gt("Header")}
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {sources.length
              ? gt(
                  "Use references for credentials. Never paste a token into a command, URL or argument.",
                )
              : gt("To pass a credential, configure a secret provider in Settings first.")}
          </p>
          {secrets.map(({ id, name: key, bearer, secret }, index) => (
            <div className="space-y-2 rounded-lg border p-2" key={id}>
              <div className="flex min-w-0 items-center gap-2">
                <Input
                  size="sm"
                  font="mono"
                  value={key}
                  autoComplete="off"
                  maxLength={128}
                  aria-label={local ? gt("Environment variable") : gt("Header")}
                  placeholder={local ? gt("JIRA_TOKEN") : gt("Authorization")}
                  onChange={(event) => setSlot(index, { name: event.target.value })}
                />
                <Select
                  value={secret.provider}
                  disabled={busy}
                  onValueChange={(next) => {
                    const choice = sources.find((item) => item.id === next);
                    if (choice) setSlot(index, { secret: { provider: choice.id, reference: "" } });
                  }}
                >
                  <SelectTrigger className="max-w-40" size="sm" aria-label={gt("Secret provider")}>
                    <SelectValue>
                      {sources.find((item) => item.id === secret.provider)?.label ??
                        secret.provider}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {sources.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={gt("Remove reference")}
                  onClick={() => {
                    reset();
                    setSecrets(secrets.filter((_, at) => at !== index));
                  }}
                >
                  <XIcon />
                </Button>
              </div>
              <Input
                size="sm"
                font="mono"
                value={secret.reference}
                maxLength={1024}
                autoComplete="off"
                aria-label={gt("Secret reference")}
                placeholder="op://Work/Jira/token"
                onChange={(event) =>
                  setSlot(index, { secret: { ...secret, reference: event.target.value } })
                }
              />
              {!local && (
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox
                    disabled={busy}
                    checked={bearer}
                    onCheckedChange={(checked) => setSlot(index, { bearer: checked })}
                  />
                  {gt("Add Bearer prefix")}
                </label>
              )}
            </div>
          ))}
        </div>
        {local && (
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <Checkbox
              disabled={busy}
              checked={allowCommand}
              onCheckedChange={(checked) => {
                reset();
                setAllowCommand(checked);
              }}
            />
            {gt("I trust this command to run on {host} during tests and tool calls.", { host })}
          </label>
        )}
      </fieldset>
      {tools && (
        <div role="status" className="space-y-1 text-sm">
          <p>
            {gt("Connected · {count, plural, one {{count} tool} other {{count} tools}}", {
              count: tools.length,
            })}
          </p>
          <p className="max-h-20 overflow-y-auto font-mono text-xs wrap-anywhere text-muted-foreground">
            {tools.map((tool) => tool.name).join(", ")}
          </p>
        </div>
      )}
      {connector && (
        <p className="text-xs text-warning-foreground">
          {gt(
            "Saving a changed server revokes its tools for every bot until you grant access again.",
          )}
        </p>
      )}
      {(error || write.error) && (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error || write.error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost-muted" disabled={busy} onClick={cancel}>
          {gt("Cancel")}
        </Button>
        <Button variant="outline" disabled={!ready} onClick={() => void check()}>
          {testing ? gt("Testing…") : gt("Test connection")}
        </Button>
        <Button disabled={!ready || !tools || !name.trim()} onClick={() => void save()}>
          {gt("Save server")}
        </Button>
      </div>
    </>
  );
}
