import {
  formatHostTime,
  sameWeekdaySource,
  weekdayChoices,
  weekdayTime,
} from "@t3tools/client-runtime/bot-jobs";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  isCodingAgent,
  weekdayHours,
  type BotSummary,
  type EnvironmentId,
  type WeekdayChange,
  type WeekdaySnapshot,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { openCommandPalette } from "~/commandPaletteBus";
import { requestConfirmDialog } from "~/confirmDialog";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { isElectron } from "~/env";
import { isMacPlatform } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { BotAvatar } from "./BotAvatar";
import { MessengerSwitch } from "./MessengerSwitch";
import { useTargetProject } from "./ProjectFields";
import { openBotPanel, showAppCatalog } from "./botPanel";
import { useBots } from "./useBots";
import { useBriefAccess } from "./useBriefAccess";
import { useWeekday } from "./useWeekday";

type Props = {
  environmentId: EnvironmentId;
  initialBotId: string | undefined;
  close: () => void;
};

export default function WeekdayDialog({ environmentId, initialBotId, close }: Props) {
  const gt = useGT();
  const [botId, select] = useState(initialBotId);
  const [saving, setSaving] = useState(false);
  const directory = useBots(environmentId);
  const bots = directory.data?.bots.filter((b) => b.enabled && !isCodingAgent(b));
  const bot = bots?.find((b) => b.id === botId);
  const feed = useWeekday(environmentId, bot?.id);
  const apps = useBriefAccess(environmentId, bot ? "profile" : null);
  const target = apps.host?.entry.target;
  const mac =
    isElectron &&
    isMacPlatform(navigator.platform) &&
    target &&
    (target._tag === "PrimaryConnectionTarget" || isDesktopLocalConnectionTarget(target));
  const pendingApps = apps.canUseApps && apps.scoped && !apps.sourceError && !apps.access;
  const unavailable =
    directory.issue ||
    feed.error ||
    (bots && (!directory.manage || (botId && (!bot || !feed.enabled))));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup variant="messenger" data-chat-settings data-weekday>
        <DialogTitle>{gt("Morning brief")}</DialogTitle>
        <div className="messenger-dialog-body">
          {unavailable ? (
            <p className="messenger-note" role="alert">
              {gt("Bot unavailable")}
            </p>
          ) : bots && !botId ? (
            <>
              <p className="messenger-note mb-3">
                {gt("Choose a bot on {host}, then select what to read.", { host: directory.host })}
              </p>
              {bots.map((b) => (
                <button
                  type="button"
                  key={b.id}
                  className="messenger-list-item"
                  onClick={() => select(b.id)}
                >
                  <BotAvatar avatar={b} />
                  {b.name}
                </button>
              ))}
              {!bots.length && (
                <button
                  className="messenger-list-item"
                  type="button"
                  onClick={() => openBotPanel({ environmentId })}
                >
                  {gt("New bot")}
                </button>
              )}
            </>
          ) : bot && feed.data && !pendingApps ? (
            <Settings
              environmentId={environmentId}
              bot={bot}
              snapshot={feed.data}
              options={weekdayChoices(apps.access, bot.id)}
              timeLabel={
                mac ? gt("Time on this Mac") : gt("Time on {host}", { host: directory.host })
              }
              close={close}
              saving={saving}
              setSaving={setSaving}
            />
          ) : (
            <p role="status" className="messenger-note">
              {gt("Loading…")}
            </p>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function Settings({
  environmentId,
  bot,
  snapshot,
  options,
  timeLabel,
  saving,
  setSaving,
  close,
}: Omit<Props, "initialBotId"> & {
  bot: BotSummary;
  snapshot: WeekdaySnapshot;
  options: ReturnType<typeof weekdayChoices>;
  timeLabel: string;
  saving: boolean;
  setSaving: (saving: boolean) => void;
}) {
  const gt = useGT();
  const change = useAtomCommand(serverEnvironment.botsWeekdayChange, { reportFailure: false });
  const { projects } = useTargetProject(environmentId, null);
  const [initial] = useState({
    plan: snapshot.brief?.plan,
    zone: snapshot.timeZone,
    revision: bot.revision,
  });
  const { plan, zone, revision } = initial;
  const [on, toggle] = useState(plan?.state === "active");
  const [hour, setHour] = useState(plan?.hour ?? 8);
  const [sources, setSources] = useState(
    () =>
      plan?.sources ??
      options
        .map((o) => o.ref)
        .filter((s) => options.filter((o) => o.ref.kind === s.kind).length === 1),
  );
  const [projectIds, setProjects] = useState(plan?.projectIds ?? []);
  const [choose, setChoose] = useState(false);
  const [error, setError] = useState("");
  const changed =
    plan?.version !== snapshot.brief?.plan.version ||
    zone !== snapshot.timeZone ||
    revision !== bot.revision;
  const missing =
    sources.some((s) => !options.some((o) => sameWeekdaySource(o.ref, s))) ||
    projectIds.some((id) => !projects.some((p) => p.id === id));
  const appName = (kind: "mail" | "calendar") => (kind === "mail" ? "Gmail" : "Google Calendar");
  const names = [
    sources.some((s) => s.kind === "mail") && appName("mail"),
    sources.some((s) => s.kind === "calendar") && appName("calendar"),
    projectIds.length > 0 && gt("Project activity"),
  ].filter(Boolean);
  const active = plan?.state === "active";
  const unchanged =
    active &&
    hour === plan.hour &&
    projectIds.length === plan.projectIds.length &&
    projectIds.every((id) => plan.projectIds.includes(id)) &&
    sources.length === plan.sources.length &&
    sources.every((s) => plan.sources.some((ref) => sameWeekdaySource(ref, s)));
  const save = async (input: WeekdayChange) => {
    if (saving || changed) return;
    setSaving(true);
    setError("");
    const result = await change({ environmentId, input });
    setSaving(false);
    if (result._tag === "Success") return close();
    const cause = squashAtomCommandFailure(result);
    setError(cause instanceof Error ? cause.message : gt("Could not save changes."));
  };
  function submit() {
    if (!on) return active ? save({ action: "pause", id: bot.id, version: plan.version }) : close();
    if (unchanged) return close();
    if (!names.length || missing) return;
    return save({
      action: "save",
      id: bot.id,
      revision,
      version: plan?.version ?? null,
      hour,
      timeZone: zone,
      sources,
      projectIds,
    });
  }
  async function remove() {
    if (
      plan &&
      (await requestConfirmDialog(gt("Remove this morning brief and its latest update?"), {
        variant: "destructive",
        initialFocus: "cancel",
      }))
    )
      await save({ action: "remove", id: bot.id, version: plan.version });
  }
  return (
    <>
      <fieldset disabled={saving || changed} className="flex min-w-0 flex-col gap-3">
        {choose ? (
          <>
            <h3>{gt("Sources")}</h3>
            {options.length > 0 && (
              <div className="profile-card">
                {options.map(({ ref, account }) => (
                  <MessengerSwitch
                    key={ref.key}
                    label={appName(ref.kind)}
                    detail={account}
                    checked={sources.some((s) => sameWeekdaySource(s, ref))}
                    change={(enabled) => {
                      const others = sources.filter((s) => s.kind !== ref.kind);
                      setSources(enabled ? [...others, ref] : others);
                    }}
                  />
                ))}
              </div>
            )}
            <div className="profile-card">
              <h3 className="px-2.5">{gt("Project activity")}</h3>
              {projects.map((p) => (
                <MessengerSwitch
                  key={p.id}
                  label={p.title}
                  detail={
                    <>
                      <span className="sr-only">{p.workspaceRoot}</span>
                      <MiddleTruncate value={p.workspaceRoot} className="flex" aria-hidden="true" />
                    </>
                  }
                  checked={projectIds.includes(p.id)}
                  disabled={projectIds.length >= 12 && !projectIds.includes(p.id)}
                  change={(enabled) =>
                    setProjects(
                      enabled ? [...projectIds, p.id] : projectIds.filter((id) => id !== p.id),
                    )
                  }
                />
              ))}
              {!projects.length && (
                <button
                  className="messenger-list-item"
                  type="button"
                  onClick={() => {
                    close();
                    openCommandPalette({ open: "add-project" });
                  }}
                >
                  {gt("Add project")}
                </button>
              )}
            </div>
            <button
              className="messenger-list-item"
              type="button"
              onClick={() => {
                close();
                showAppCatalog();
              }}
            >
              {gt("Connect apps")}
            </button>
          </>
        ) : (
          <>
            <div className="profile-card">
              <MessengerSwitch
                label={gt("Weekday mornings")}
                detail={gt("A private message from {name}", { name: bot.name })}
                checked={on}
                change={toggle}
              />
            </div>
            {on && (
              <div className="messenger-field weekday-time">
                <strong className="font-medium">{timeLabel}</strong>
                <Select
                  value={hour}
                  onValueChange={(value) => {
                    if (value) setHour(value);
                  }}
                >
                  <SelectTrigger variant="messenger" size="messenger" aria-label={timeLabel}>
                    <SelectValue>{weekdayTime(hour)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {weekdayHours.map((h) => (
                      <SelectItem key={h} value={h}>
                        {weekdayTime(h)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            )}
            <button
              type="button"
              aria-label={gt("Change sources")}
              className="weekday-sources group cursor-pointer text-start text-sm"
              onClick={() => setChoose(true)}
            >
              <span className="mx-2.5 block text-xs text-(--chat-faint)">{gt("Sources")}</span>
              <span className="underline-offset-4 group-hover:underline">
                {names.join(" · ") || gt("Change sources")}
              </span>
            </button>
            <p className="messenger-note">
              {on && unchanged && plan
                ? [
                    gt("Next run"),
                    formatHostTime(plan, plan.nextAt, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    }),
                    zone,
                  ].join(" · ")
                : gt("Read only · No model calls · {zone}", { zone })}
            </p>
          </>
        )}
        {missing && (
          <p className="messenger-note" role="alert">
            {gt("A selected source is unavailable. Check access or clear the selection.")}{" "}
            <button
              className="cursor-pointer underline"
              type="button"
              onClick={() => {
                setProjects([]);
                setSources([]);
              }}
            >
              {gt("Clear selection")}
            </button>
          </p>
        )}
      </fieldset>
      {!saving && (changed || error) && (
        <p className="messenger-note" role="alert">
          {changed
            ? gt("This request changed or is no longer available. Review the current result.")
            : error}
        </p>
      )}
      <div className="messenger-actions flex-wrap">
        {choose ? (
          <button className="messenger-solid" type="button" onClick={() => setChoose(false)}>
            {gt("Done")}
          </button>
        ) : (
          <>
            {plan && (
              <button
                className="me-auto"
                type="button"
                disabled={saving || changed}
                onClick={remove}
              >
                {gt("Remove")}
              </button>
            )}
            <button type="button" disabled={saving} onClick={close}>
              {gt("Cancel")}
            </button>
            <button
              type="button"
              className="messenger-solid"
              disabled={saving || changed || (on && (!names.length || missing))}
              onClick={submit}
            >
              {gt("Save")}
            </button>
          </>
        )}
      </div>
    </>
  );
}
