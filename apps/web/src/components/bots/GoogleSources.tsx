import type {
  BriefAccess,
  BriefGoogleAccount,
  BriefGoogleInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";

export function GoogleSources({
  environmentId,
  host,
  access,
  disabled,
  onConnected,
}: {
  environmentId: EnvironmentId;
  host: string;
  access: BriefAccess;
  disabled: boolean;
  onConnected: (keys: readonly string[]) => void;
}) {
  const gt = useGT();
  const manage = useAtomCommand(serverEnvironment.botsBriefGoogle, { reportFailure: false });
  const [accounts, setAccounts] = useState<readonly BriefGoogleAccount[]>([]);
  const [keys, setKeys] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const connected = access.sources.filter((source) => !source.sample);
  const issues = {
    offline: gt("Codex didn’t respond. Check that it’s installed and signed in on this host."),
    limited: gt("Rate limited. Try again later."),
    denied: gt("Not available. Connect it in Codex’s app settings, then check again."),
  };
  async function send(input: BriefGoogleInput) {
    setBusy(true);
    const reply = await manage({ environmentId, input });
    const ok = reply._tag === "Success";
    setBusy(false);
    setFailed(!ok);
    setKeys([]);
    setAccounts(ok && input.action === "check" ? reply.value : []);
    if (ok && input.action === "connect") onConnected(input.keys);
  }
  return (
    <div role="group" aria-label={gt("Google access")} className="my-2 space-y-1 border-t pt-2">
      <p className="text-xs text-muted-foreground">
        {gt(
          "Gmail and Google Calendar are read through the apps already connected to Codex on {host}, only when you check access, connect, run a brief or keep a reply. Loopy never sends mail or changes events.",
          { host },
        )}
      </p>
      {(failed || access.google?.unavailable) && (
        <p role="alert" className="text-xs text-warning-foreground">
          {failed
            ? gt("Could not update Google access. Check it again.")
            : gt("Saved Google access could not be read. Check access and connect again.")}
        </p>
      )}
      {accounts.map(({ kind, found, issue }) => {
        const name = kind === "mail" ? gt("Gmail Inbox") : gt("Primary Google Calendar");
        const current = connected.find((source) => source.kind === kind);
        if (!found || current?.key === found.key)
          return (
            <p key={kind} className="px-1">
              {name}{" "}
              <small className="text-muted-foreground">
                {found ? gt("Connected") : issues[issue ?? "denied"]}
              </small>
            </p>
          );
        return (
          <label
            key={kind}
            className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1 hover:bg-background"
          >
            <Checkbox
              checked={keys.includes(found.key)}
              disabled={disabled || busy}
              onCheckedChange={(checked) =>
                setKeys(
                  checked
                    ? [...keys, found.key]
                    : keys.filter((selected) => selected !== found.key),
                )
              }
            />
            <span className="shrink-0">{name}</span>
            <small className="truncate text-muted-foreground">
              {current
                ? gt("{account} · Replaces {previous}", {
                    account: found.account,
                    previous: current.account,
                  })
                : found.account}
            </small>
          </label>
        );
      })}
      <div className="flex flex-wrap items-center gap-1">
        {keys.length > 0 && (
          <Button
            size="xs"
            disabled={disabled || busy}
            onClick={() => void send({ action: "connect", keys })}
          >
            {gt("Connect selected")}
          </Button>
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => void send({ action: "check" })}
        >
          {busy ? gt("Checking…") : gt("Check Google access")}
        </Button>
        {connected.map(({ key, label }) => (
          <Button
            key={key}
            size="xs"
            variant="ghost-muted"
            disabled={disabled || busy}
            onClick={() => void send({ action: "disconnect", key })}
          >
            {gt("Disconnect {source}", { source: label })}
          </Button>
        ))}
      </div>
      {connected.some((source) => source.kind === "mail") && (
        <p className="text-xs text-muted-foreground">
          {gt(
            "Kept replies stay on this host after you disconnect. Discard them first to remove them.",
          )}
        </p>
      )}
    </div>
  );
}
