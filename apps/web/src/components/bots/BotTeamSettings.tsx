import type { ProjectProfile } from "@t3tools/client-runtime/state/project-profiles";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironments } from "~/state/environments";
import { useUiStateStore } from "~/uiStateStore";
import { SettingsRow } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { BotAvatar } from "./BotAvatar";
import { botIssue, botKey, type BotRef, type BotTeamEdit } from "./botTeams";
import { useBotMember, useBots } from "./useBots";
import { useBotTeam } from "./useBotTeam";

type EditTeam = (edit: BotTeamEdit) => void;

export function BotTeamSettings({ profiles }: { profiles: readonly ProjectProfile[] }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const activeId = useUiStateStore((state) => state.activeProjectProfileId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const profile = profiles.find(({ id }) => id === (editingId ?? activeId)) ?? profiles[0];
  const { members, edit } = useBotTeam(profile?.id ?? null);
  if (!profile) return null;
  const hosts = environments.filter((entry) => entry.serverConfig?.environment.capabilities.bots);
  const selected = new Set(members.map(botKey));
  return (
    <SettingsRow
      title={gt("Profile team")}
      description={gt(
        "Choose which bots appear first on this device. Each bot keeps its Home and permissions.",
      )}
      devicePreference
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 max-w-full">
          <Select
            items={profiles.map(({ id, name }) => ({ value: id, label: name }))}
            value={profile.id}
            onValueChange={setEditingId}
          >
            <SelectTrigger size="sm" aria-label={gt("Profile")}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {profiles.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <Menu>
          <MenuTrigger render={<Button variant="outline" size="sm" disabled={!hosts.length} />}>
            <PlusIcon />
            {gt("Add bot")}
          </MenuTrigger>
          <MenuPopup align="end">
            {hosts.map(({ environmentId }) => (
              <HostChoices
                key={environmentId}
                environmentId={environmentId}
                selected={selected}
                edit={edit}
              />
            ))}
          </MenuPopup>
        </Menu>
      </div>
      {!members.length && <p className="text-xs text-muted-foreground">{gt("All bots")}</p>}
      {members.map((member, index) => (
        <MemberRow
          key={botKey(member)}
          member={member}
          first={index === 0}
          last={index === members.length - 1}
          edit={edit}
        />
      ))}
    </SettingsRow>
  );
}

function HostChoices({
  environmentId,
  selected,
  edit,
}: {
  environmentId: EnvironmentId;
  selected: ReadonlySet<string>;
  edit: EditTeam;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { data, host, issue } = useBots(environmentId);
  if (!data?.bots.length) {
    return (
      <MenuItem disabled>
        {host} · {issue ? resolve(issue) : data ? gt("No bots") : gt("Loading…")}
      </MenuItem>
    );
  }
  return data.bots.map((bot) => {
    const member = { environmentId, botId: bot.id };
    const reason = botIssue(bot);
    const included = selected.has(botKey(member));
    return (
      <MenuItem
        key={bot.id}
        disabled={!!reason || included}
        onClick={() => edit({ type: "add", member })}
      >
        <BotAvatar avatar={bot.avatar} />
        <span className="min-w-0">
          <span className="block truncate">{bot.name}</span>
          <span className="block text-xs text-muted-foreground">
            {host}
            {reason && <> · {resolve(reason)}</>}
          </span>
        </span>
        {included && <span className="ms-auto text-xs">{gt("Added")}</span>}
      </MenuItem>
    );
  });
}

function MemberRow({
  member,
  first,
  last,
  edit,
}: {
  member: BotRef;
  first: boolean;
  last: boolean;
  edit: EditTeam;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { bot, host, issue } = useBotMember(member);
  const reason = issue ?? (bot && botIssue(bot));
  const name = bot?.name ?? member.botId;
  return (
    <div className="flex items-center gap-2 text-sm">
      {bot && <BotAvatar avatar={bot.avatar} size={22} />}
      <div className="min-w-0 flex-1">
        <div className="truncate">{name}</div>
        <div className="text-xs text-muted-foreground">
          {host}
          {reason && <> · {resolve(reason)}</>}
        </div>
      </div>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label={gt("Move {name} up", { name })}
        disabled={first}
        onClick={() => edit({ type: "move", member, offset: -1 })}
      >
        <ArrowUpIcon />
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label={gt("Move {name} down", { name })}
        disabled={last}
        onClick={() => edit({ type: "move", member, offset: 1 })}
      >
        <ArrowDownIcon />
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label={gt("Remove {name}", { name })}
        onClick={() => edit({ type: "remove", member })}
      >
        <XIcon />
      </Button>
    </div>
  );
}
