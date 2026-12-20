import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useUiStateStore } from "~/uiStateStore";
import { useOptionalSettingsScope } from "../settings/SettingsScopeContext";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import { Button } from "../ui/button";
import { BotAvatar } from "./BotAvatar";
import { BotTeamSettings } from "./BotTeamSettings";
import { openBotPanel } from "./botPanel";
import { useBots } from "./useBots";

export function BotSettingsSection() {
  const gt = useGT();
  const context = useOptionalSettingsScope();
  const settings = useSearchableSetting();
  const hosts = context?.connectedEnvironments.filter(
    (candidate) => candidate.serverConfig?.environment.capabilities.bots,
  );
  const profiles = useUiStateStore((state) => state.projectProfiles);
  if (!hosts?.length && !profiles.length) return null;
  return (
    <SettingsSection id="bots" title={gt("Bots")}>
      {profiles.length > 0 && <BotTeamSettings profiles={profiles} />}
      {!!hosts?.length && (
        <SettingsRow
          {...settings("bot-profiles")}
          description={gt("Manage each bot’s Soul, notes and MCP tools on its host.")}
        >
          {hosts.map(({ environmentId, label }) => (
            <HostBotSettings key={environmentId} environmentId={environmentId} host={label} />
          ))}
        </SettingsRow>
      )}
    </SettingsSection>
  );
}

function HostBotSettings({ environmentId, host }: { environmentId: EnvironmentId; host: string }) {
  const gt = useGT();
  const { data, manage } = useBots(environmentId);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium">{host}</span>
        {manage ? (
          <Button variant="outline" size="sm" onClick={() => openBotPanel({ environmentId })}>
            {gt("New bot")}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">{gt("Read only")}</span>
        )}
      </div>
      {data?.bots.map((bot) => (
        <div key={bot.id} className="flex items-center gap-2 text-sm">
          <BotAvatar avatar={bot.avatar} size={22} />
          <span className="min-w-0 flex-1 truncate">{bot.name}</span>
          {!bot.enabled && <span className="text-xs text-muted-foreground">{gt("Disabled")}</span>}
          {manage && (
            <>
              <Button
                variant="ghost-muted"
                size="xs"
                onClick={() => openBotPanel({ environmentId, botId: bot.id, tab: "connectors" })}
              >
                {gt("Connectors")}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => openBotPanel({ environmentId, botId: bot.id })}
              >
                {gt("Edit bot")}
                <ChevronRightIcon />
              </Button>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
