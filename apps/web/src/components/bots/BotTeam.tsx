import { chatIdentity } from "@t3tools/client-runtime/bot-jobs";
import type {
  BotSummary,
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
  Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MessageCircleIcon, PlusIcon, UsersIcon, UsersRoundIcon } from "lucide-react";
import { useEnvironment } from "~/state/environments";
import { Button } from "../ui/button";
import { DialogDescription, DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";
import { activeTeam, useChatPanel, showChatPanel, closeChatPanel } from "./chatDock";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel, type BotPanel } from "./botPanel";
import { useBots, useBotWrite, useOpenBotHome } from "./useBots";

export function TeamButton({
  environmentId,
  leadId: identityId,
  thread,
  labeled = false,
  projectId,
}: {
  environmentId: EnvironmentId;
  leadId: string;
  thread?: ScopedThreadRef;
  labeled?: boolean;
  projectId?: ProjectId;
}) {
  const gt = useGT();
  const dock = useChatPanel(thread ?? null);
  const teams = useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botTeams;
  const { data, manage } = useBots(environmentId, teams === true);
  const leadId = chatIdentity(data, identityId)?.membership?.leadId ?? identityId;
  if (!teams || !manage || !data?.bots.some((bot) => bot.id === leadId && bot.enabled)) return null;
  const faces = activeTeam(data.teammates, leadId).slice(0, 3);
  const selected = dock?.kind === "team" && dock.leadId === leadId;
  const open = () =>
    thread
      ? selected
        ? closeChatPanel()
        : showChatPanel(thread, { kind: "team", leadId })
      : openBotPanel({ environmentId, teamFor: leadId, ...(projectId && { projectId }) });
  if (labeled)
    return (
      <button
        type="button"
        className="messenger-team"
        aria-pressed={selected}
        aria-label={gt("Team")}
        onClick={open}
      >
        {faces?.length ? (
          <span className="flex -space-x-0.5">
            {faces.map((member) => (
              <BotAvatar key={member.id} avatar={member} size={16} />
            ))}
          </span>
        ) : (
          <UsersIcon size={17} strokeWidth={1.8} />
        )}
        <span className="truncate">{gt("Team")}</span>
      </button>
    );
  return (
    <Button
      size="sm-pill"
      variant="ghost-muted"
      title={gt("Team")}
      aria-label={gt("Team")}
      onClick={open}
    >
      {faces?.length ? (
        <span className="flex -space-x-1">
          {faces.map((member) => (
            <span
              key={member.id}
              className="flex size-5 items-center justify-center rounded-full bg-background ring-1 ring-background"
            >
              <BotAvatar avatar={member} size={16} />
            </span>
          ))}
        </span>
      ) : (
        <UsersRoundIcon />
      )}
    </Button>
  );
}

export function BotTeam({
  target,
  lead,
  members,
}: {
  target: BotPanel;
  lead: BotSummary;
  members: readonly Teammate[];
}) {
  const gt = useGT();
  const { environmentId, projectId } = target;
  const write = useBotWrite(environmentId);
  const openHome = useOpenBotHome(environmentId);
  async function chat(member: Teammate) {
    if (member.kind === "coding") {
      openBotPanel({ environmentId, newChatFor: member.id });
      return;
    }
    await openHome(member);
    openBotPanel(null);
  }
  const team = { environmentId, memberOf: lead.id, ...(projectId && { projectId }) };
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-2 pe-6">
            <BotAvatar avatar={lead} size={26} />
            <span className="truncate">
              {lead.name} · {gt("Team")}
            </span>
          </span>
        </DialogTitle>
        <DialogDescription>
          {gt("Each teammate has a private memory and works only for {name}.", { name: lead.name })}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <ul className="divide-y">
          {members
            .filter((member) => member.membership.leadId === lead.id)
            .map((member) => (
              <li className="flex items-center gap-2 py-2" key={member.id}>
                <button
                  type="button"
                  disabled={!member.enabled || write.saving}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg p-1.5 text-start hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50"
                  onClick={() => openBotPanel({ ...team, botId: member.id })}
                >
                  <BotAvatar avatar={member} size={32} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{member.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {member.membership.role} ·{" "}
                      {member.kind === "coding" ? gt("Coding agent") : gt("Bot")}
                    </span>
                  </span>
                </button>
                {member.enabled && (
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    disabled={write.saving}
                    aria-label={gt("Open {name} chat", { name: member.name })}
                    title={gt("Open {name} chat", { name: member.name })}
                    onClick={() => void chat(member)}
                  >
                    <MessageCircleIcon />
                  </Button>
                )}
                {member.enabled && (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    disabled={write.saving}
                    onClick={() => openBotPanel({ ...team, botId: member.id, tab: "memory" })}
                  >
                    {gt("Memory", { $context: "saved bot notes" })}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost-muted"
                  disabled={write.saving}
                  onClick={() =>
                    void write.save({
                      type: "enable",
                      id: member.id,
                      revision: member.revision,
                      leadId: lead.id,
                      enabled: !member.enabled,
                    })
                  }
                >
                  {member.enabled ? gt("Remove") : gt("Restore")}
                </Button>
              </li>
            ))}
        </ul>
        <Button
          size="sm-pill"
          variant="secondary"
          onClick={() => openBotPanel(team)}
          disabled={write.saving}
        >
          <PlusIcon />
          {gt("Add teammate")}
        </Button>
        {write.error && (
          <p className="text-sm text-destructive-foreground" role="alert">
            {write.error}
          </p>
        )}
      </DialogPanel>
    </>
  );
}
