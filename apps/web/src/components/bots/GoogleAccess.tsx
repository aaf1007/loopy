import { googleCheckFor } from "@t3tools/client-runtime/bot-jobs";
import type {
  BotSummary,
  BriefAccess,
  BriefGoogleAccount,
  BriefGoogleInput,
  EnvironmentId,
  GmailPermissions,
  GmailReview,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, RefreshCwIcon, UserRoundIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { DialogPopup, DialogTitle } from "../ui/dialog";
import { AppHeader } from "./AppHeader";
import { MessengerSwitch } from "./MessengerSwitch";

type Props = {
  bot: BotSummary;
  host: string;
  environmentId: EnvironmentId;
  kind: BriefGoogleAccount["kind"];
  access: BriefAccess | null;
  failed: boolean;
  back: () => void;
  review?: { envelope: GmailReview; resume: () => void } | undefined;
};

export function GoogleAccess({
  bot,
  host,
  environmentId,
  kind,
  access,
  failed,
  back,
  review,
}: Props) {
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
  const environment = useEnvironment(environmentId);
  const reviewed = mail && environment?.serverConfig?.environment.capabilities.botReviewedMail;
  const replacing = saved && found && found.key !== saved.key;
  const existing = !!granted && !replacing;
  const last = saved && !replacing ? googleCheckFor(access, saved.key) : undefined;
  const issue = account?.issue ?? (last?.denied ? "denied" : null);
  const checkAgain = !!issue || !!unavailable || error;
  const savedGrant = existing ? saved?.mail?.find((item) => item.id === bot.id) : undefined;
  const available = account?.found
    ? (account.found.mail ?? { saveDraft: false, send: false })
    : last?.mail;
  const [selection, setSelection] = useState<{
    version: string;
    key: string;
    permissions: GmailPermissions;
  } | null>(null);
  const permissions =
    selection && selection.version === version && selection.key === found?.key
      ? selection.permissions
      : { saveDraft: !!savedGrant?.saveDraft, send: !!savedGrant?.send };
  const changed =
    permissions.saveDraft !== !!savedGrant?.saveDraft || permissions.send !== !!savedGrant?.send;
  const canEdit = !!reviewed && !!account?.found && !checkAgain;
  const shouldCheck = checkAgain || (existing ? reviewed && !canEdit : !found);
  const resume =
    canEdit &&
    existing &&
    !changed &&
    review &&
    account.found.key === review.envelope.key &&
    account.found.account === review.envelope.from &&
    available?.[review.envelope.operation] &&
    permissions[review.envelope.operation]
      ? review.resume
      : undefined;
  function toggle(action: keyof GmailPermissions, on: boolean) {
    if (!version || !found || !canEdit) return;
    setSelection({ version, key: found.key, permissions: { ...permissions, [action]: on } });
  }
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
      setSelection(null);
      return;
    }
    if (input.action !== "check") return back();
    setSelection(null);
    const match = result.value.find((item) => item.kind === kind);
    if (match) setChecked({ account: match, version });
    else setError(true);
  }
  function apply() {
    if (!version) return;
    const grant = { id: bot.id, revision: bot.revision, version };
    if (resume) return resume();
    if (shouldCheck) return send({ action: "check", kind });
    if (found)
      return send({
        action: "connect",
        keys: [found.key],
        grant: { ...grant, ...(canEdit && changed && { mail: permissions }) },
      });
    return send({ action: "check", kind });
  }
  return (
    <DialogPopup variant="messenger" data-chat-settings data-app-access>
      <DialogTitle>{gt("App access")}</DialogTitle>
      <div className="messenger-dialog-body">
        <div className="flex flex-col gap-3">
          <AppHeader
            id={mail ? "gmail" : "calendar"}
            name={label}
            tip={mail ? gt("Summarize mail and draft replies.") : gt("See what’s coming up.")}
          />
          <div className={saved ? "profile-card" : "messenger-field wrap-anywhere"}>
            {!saved && gt("Account")}
            <button
              type="button"
              className={
                saved
                  ? "flex min-h-8.5 w-full cursor-pointer items-center gap-2.25 rounded-xl px-2.5 py-2 text-start hover:bg-(--chat-soft) disabled:cursor-default"
                  : "messenger-list-item mt-1.5 min-h-10 bg-(--chat-field) disabled:cursor-default"
              }
              disabled={disabled || (!found && !existing)}
              onClick={() => void send({ action: "check", kind })}
            >
              {saved && <UserRoundIcon size={16} />}
              <span className="min-w-0 flex-1 wrap-anywhere">
                {found?.account ??
                  (existing && saved
                    ? saved.account
                    : busy
                      ? gt("Checking…")
                      : gt("Not connected"))}
              </span>
              <span className="max-w-[40%] text-xs wrap-anywhere text-(--chat-sub)">
                Codex · {host}
              </span>
              {(found || existing) && <RefreshCwIcon size={14} className="text-(--chat-sub)" />}
            </button>
          </div>
          <div>
            <p className="mt-0.75 mb-1.75 px-2.5 text-xs font-bold text-(--chat-faint)">
              {gt("Permissions for {name}", { name: bot.name })}
            </p>
            {checkAgain ? (
              <div className="profile-card messenger-note">
                {issue === "denied" ? gt("Access denied") : gt("Unavailable")}
              </div>
            ) : (
              <div className="profile-card">
                <div className="flex items-center justify-between border-b border-(--chat-line) px-2.5 pt-2 pb-3.5">
                  {mail ? gt("Read messages") : gt("Read events")}
                  {existing && <CheckIcon size={17} />}
                </div>
                <div className="pt-1.5">
                  {reviewed && (available || savedGrant) ? (
                    (["saveDraft", "send"] as const).map((action) => (
                      <MessengerSwitch
                        key={action}
                        label={action === "send" ? gt("Send email") : gt("Save drafts in Gmail")}
                        detail={
                          available && !available[action]
                            ? gt("Unavailable")
                            : gt("Ask before every action")
                        }
                        checked={permissions[action]}
                        disabled={
                          disabled || !canEdit || (!available?.[action] && !permissions[action])
                        }
                        change={(on) => toggle(action, on)}
                      />
                    ))
                  ) : (
                    <MessengerSwitch
                      label={mail ? gt("Send email") : gt("Create events")}
                      detail={
                        reviewed && !account ? gt("Ask before every action") : gt("Read only")
                      }
                      checked={false}
                      disabled
                      change={() => {}}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
          <p className="messenger-note" role="status">
            {unavailable
              ? gt("Saved Google access could not be read. Check access and connect again.")
              : error
                ? gt("Could not update Google access. Check it again.")
                : issue
                  ? issues[issue]
                  : replacing
                    ? gt("Replacing {account} removes its access for every bot on this host.", {
                        account: saved.account,
                      })
                    : existing
                      ? gt("Changes apply to all chats with {name}.", { name: bot.name })
                      : gt(
                          "Only {name} receives this access. Other bots need their own permission.",
                          { name: bot.name },
                        )}
          </p>
          {existing && saved && version && (
            <button
              type="button"
              className="min-h-8.5 cursor-pointer self-center rounded-full px-3.5 py-1.75 text-caption font-semibold text-(--chat-red) hover:bg-(--chat-press)"
              disabled={disabled}
              onClick={() =>
                void send({
                  action: "revoke",
                  key: saved.key,
                  grant: { id: bot.id, revision: bot.revision, version },
                })
              }
            >
              {gt("Remove access for {name}", { name: bot.name })}
            </button>
          )}
          <div className="messenger-actions -mt-3">
            <button type="button" disabled={busy} onClick={back}>
              {gt("Back")}
            </button>
            <button
              type="button"
              disabled={disabled || (existing && !shouldCheck && !changed && !resume)}
              className="messenger-solid"
              onClick={() => void apply()}
            >
              {resume
                ? gt("Review email")
                : shouldCheck
                  ? gt("Check Google access")
                  : existing
                    ? gt("Save access")
                    : gt("Allow for {name}", { name: bot.name })}
            </button>
          </div>
        </div>
      </div>
    </DialogPopup>
  );
}
