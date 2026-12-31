import type {
  BotSummary,
  BriefAccess,
  BriefGoogleAccount,
  BriefGoogleInput,
  EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { DialogPopup, DialogTitle } from "../ui/dialog";
import { AppMark } from "./AppMark";
import { MessengerSwitch } from "./MessengerSwitch";

type Props = {
  bot: BotSummary;
  host: string;
  environmentId: EnvironmentId;
  kind: BriefGoogleAccount["kind"];
  access: BriefAccess | null;
  failed: boolean;
  back: () => void;
};

export function GoogleAccess({ bot, host, environmentId, kind, access, failed, back }: Props) {
  const gt = useGT();
  const manage = useAtomCommand(serverEnvironment.botsBriefGoogle, { reportFailure: false });
  const [checked, setChecked] = useState<{ account: BriefGoogleAccount; version: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const version = access?.google?.version;
  const saved = access?.sources.find((source) => !source.sample && source.kind === kind);
  const granted = saved?.botIds?.includes(bot.id);
  const account = checked?.version === version ? checked?.account : null;
  const found = account ? account.found : saved;
  const unavailable = failed || access?.google?.unavailable;
  const disabled = busy || !version || !!unavailable;
  const mail = kind === "mail";
  const label = mail ? "Gmail" : "Google Calendar";
  const issues = {
    offline: gt("Codex didn’t respond. Check that it’s installed and signed in on this host."),
    limited: gt("Rate limited. Try again later."),
    denied: gt("Not available. Connect it in Codex’s app settings, then check again."),
  };
  async function send(input: BriefGoogleInput) {
    if (disabled || !version) return;
    setBusy(true);
    const result = await manage({ environmentId, input });
    setBusy(false);
    setError(result._tag !== "Success");
    if (result._tag !== "Success") {
      setChecked(null);
      return;
    }
    if (input.action !== "check") return back();
    const match = result.value.find((item) => item.kind === kind);
    if (match) setChecked({ account: match, version });
    else setError(true);
  }
  function apply() {
    if (!version) return;
    const grant = { id: bot.id, revision: bot.revision, version };
    if (granted && saved) return send({ action: "revoke", key: saved.key, grant });
    if (found) return send({ action: "connect", keys: [found.key], grant });
    return send({ action: "check", kind });
  }
  return (
    <DialogPopup variant="messenger" data-chat-settings data-app-access>
      <DialogTitle>{gt("App access")}</DialogTitle>
      <div className="messenger-dialog-body">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col items-center text-center">
            <AppMark app={mail ? "gmail" : "calendar"} size={36} />
            <h2 className="mt-2 font-semibold tracking-tight">{label}</h2>
            <p className="messenger-note mt-1 mb-1.75">
              {mail ? gt("Summarize mail and draft replies.") : gt("See what’s coming up.")}
            </p>
          </div>
          <div className="messenger-field wrap-anywhere">
            {gt("Account")} · Codex · {host}
            <button
              type="button"
              className="messenger-list-item mt-1.5 min-h-10 bg-(--chat-field) disabled:cursor-default"
              disabled={disabled || granted || !found}
              onClick={() => void send({ action: "check", kind })}
            >
              <span className="min-w-0 flex-1 wrap-anywhere">
                {found?.account ?? (busy ? gt("Checking…") : gt("Not connected"))}
              </span>
              {!granted && found && <RefreshCwIcon size={14} className="text-(--chat-sub)" />}
            </button>
          </div>
          <div>
            <p className="mt-0.75 mb-1.75 px-2.5 text-xs font-semibold text-(--chat-faint)">
              {gt("Permissions for {name}", { name: bot.name })}
            </p>
            <div className="profile-card">
              <div className="flex items-center justify-between border-b border-(--chat-line) px-2.5 pt-2 pb-3.5">
                {mail ? gt("Read messages") : gt("Read events")}
                <CheckIcon size={17} />
              </div>
              <div className="pt-1.5">
                <MessengerSwitch
                  label={mail ? gt("Send email") : gt("Create events")}
                  detail={gt("Read only")}
                  checked={false}
                  disabled
                  change={() => {}}
                />
              </div>
            </div>
          </div>
          <p className="messenger-note" role="status">
            {unavailable
              ? gt("Saved Google access could not be read. Check access and connect again.")
              : error
                ? gt("Could not update Google access. Check it again.")
                : account?.issue
                  ? issues[account.issue]
                  : saved && found && found.key !== saved.key
                    ? gt("Replacing {account} removes its access for every bot on this host.", {
                        account: saved.account,
                      })
                    : gt(
                        "Only {name} can use this permission for briefs. Other bots need their own access.",
                        { name: bot.name },
                      )}
          </p>
          <div className="messenger-actions -mt-3">
            <button type="button" disabled={busy} onClick={back}>
              {gt("Back")}
            </button>
            <button
              type="button"
              disabled={disabled}
              className="messenger-solid"
              onClick={() => void apply()}
            >
              {granted
                ? gt("Remove {source} for {name}", { source: label, name: bot.name })
                : found
                  ? gt("Allow for {name}", { name: bot.name })
                  : gt("Check Google access")}
            </button>
          </div>
        </div>
      </div>
    </DialogPopup>
  );
}
