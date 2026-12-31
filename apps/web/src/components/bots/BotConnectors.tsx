import type {
  BotConnector,
  BotConnectorApp,
  BotConnectorSummary,
  BotDirectory,
  BotGrant,
  EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon, PlusIcon, UnplugIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { ConnectorEditor } from "./ConnectorEditor";
import { useBotWrite } from "./useBots";

export type ConnectorEditorTarget = { connector: BotConnector | null; app?: BotConnectorApp };
type Props = {
  environmentId: EnvironmentId;
  directory: BotDirectory;
  host: string;
  grants: readonly BotGrant[];
  change: (grants: readonly BotGrant[]) => void;
  editing: ConnectorEditorTarget | null;
  edit: (target: ConnectorEditorTarget | null) => void;
};

function withGrant(
  grants: readonly BotGrant[],
  connector: BotConnectorSummary,
  tools: readonly string[],
) {
  const remaining = grants.filter((item) => item.id !== connector.id);
  return tools.length
    ? [...remaining, { id: connector.id, revision: connector.revision, tools }]
    : remaining;
}

export function BotConnectors({
  environmentId,
  directory,
  host,
  grants,
  change,
  editing,
  edit,
}: Props) {
  const gt = useGT();
  const [expanded, setExpanded] = useState<string | null>(null);
  const stale = grants.filter(
    (item) =>
      !directory.connectors.some(
        (saved) => saved.id === item.id && saved.revision === item.revision,
      ),
  );
  if (editing) {
    return (
      <ConnectorEditor
        environmentId={environmentId}
        host={host}
        connector={editing.connector}
        initialApp={editing.app}
        cancel={() => edit(null)}
        saved={(id) => {
          if (grants.some((item) => item.id === id))
            change(grants.filter((item) => item.id !== id));
          setExpanded(id);
          edit(null);
        }}
      />
    );
  }
  return (
    <>
      <div className="space-y-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">{gt("MCP servers")}</h3>
          <Button size="sm" variant="outline" onClick={() => edit({ connector: null })}>
            <PlusIcon />
            {gt("Add MCP server")}
          </Button>
        </div>
        <p className="text-muted-foreground">
          {gt(
            "Choose which tools this bot can use with Codex or Claude Code. Save the bot to apply access.",
          )}
        </p>
      </div>
      {stale.length > 0 && (
        <div className="text-sm text-warning-foreground" role="status">
          {gt(
            "A server changed or was removed. Its old tools are blocked. Review your selection before saving.",
          )}
          <Button
            variant="link"
            size="sm"
            onClick={() => change(grants.filter((item) => !stale.includes(item)))}
          >
            {gt("Clear old access")}
          </Button>
        </div>
      )}
      <div className="divide-y">
        {directory.connectors.map((summary) => {
          const selected =
            grants.find((item) => item.id === summary.id && item.revision === summary.revision)
              ?.tools ?? [];
          const open = expanded === summary.id;
          return (
            <div key={summary.id} className="py-1">
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-2 rounded-md py-2 pe-2 text-left text-sm font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                aria-expanded={open}
                onClick={() => setExpanded(open ? null : summary.id)}
              >
                <ChevronRightIcon
                  className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-90")}
                />
                <span className="min-w-0 flex-1 truncate">{summary.name}</span>
                <span className="text-xs text-muted-foreground">
                  {gt("{count} selected", { count: selected.length })}
                </span>
              </button>
              {open && (
                <ConnectorTools
                  environmentId={environmentId}
                  summary={summary}
                  edit={edit}
                  tools={selected}
                  change={(tools) => change(withGrant(grants, summary, tools))}
                />
              )}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {gt(
          "Tools configured in your provider are separate. Use a read-only account if the bot should never write.",
        )}
      </p>
    </>
  );
}

function ConnectorTools({
  environmentId,
  summary,
  tools,
  edit,
  change,
}: {
  environmentId: EnvironmentId;
  summary: BotConnectorSummary;
  tools: readonly string[];
  edit: Props["edit"];
  change: (tools: readonly string[]) => void;
}) {
  const gt = useGT();
  const { data, error, refresh } = useEnvironmentQuery(
    serverEnvironment.botsGetConnector({ environmentId, input: { id: summary.id } }),
  );
  const [confirming, setConfirming] = useState(false);
  const write = useBotWrite(environmentId);
  if (error)
    return (
      <p role="alert">
        {error}
        <Button variant="link" onClick={refresh}>
          {gt("Retry")}
        </Button>
      </p>
    );
  if (!data || data.revision !== summary.revision)
    return <p className="text-sm">{gt("Loading…")}</p>;
  const disconnect = async () => {
    if (await write.save({ type: "disconnect", id: data.id, revision: data.revision })) change([]);
  };
  return (
    <div className="space-y-2 pb-2 ps-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="me-auto text-xs text-muted-foreground">
          {data.type === "http" ? gt("Streamable HTTP") : gt("Local command")}
        </span>
        <Button variant="ghost-muted" size="xs" onClick={() => edit({ connector: data })}>
          {gt("Edit server")}
        </Button>
        <Button variant="ghost-destructive" size="xs" onClick={() => setConfirming(!confirming)}>
          <UnplugIcon />
          {gt("Disconnect")}
        </Button>
      </div>
      {confirming && (
        <div className="space-y-2">
          <p className="text-sm">{gt("Disconnect this server for every bot on this host?")}</p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="xs"
              disabled={write.saving}
              onClick={() => setConfirming(false)}
            >
              {gt("Cancel")}
            </Button>
            <Button
              variant="destructive"
              size="xs"
              disabled={write.saving}
              onClick={() => void disconnect()}
            >
              {gt("Disconnect for all bots")}
            </Button>
          </div>
          {write.error && (
            <p role="alert" className="text-sm text-destructive-foreground">
              {write.error}
            </p>
          )}
        </div>
      )}
      {data.tools.length === 0 && (
        <p className="text-xs text-muted-foreground">{gt("This server returned no tools.")}</p>
      )}
      {data.tools.map((tool) => {
        const selected = tools.includes(tool.name);
        return (
          <label key={tool.name} className="flex cursor-pointer items-start gap-2 py-1">
            <Checkbox
              aria-label={tool.name}
              checked={selected}
              disabled={!selected && tools.length >= 128}
              onCheckedChange={(checked) =>
                change(checked ? [...tools, tool.name] : tools.filter((name) => name !== tool.name))
              }
            />
            <span className="min-w-0">
              <span className="block font-mono text-xs wrap-anywhere">{tool.name}</span>
              <span className="mt-0.5 block text-xs wrap-anywhere text-muted-foreground">
                {tool.description}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
