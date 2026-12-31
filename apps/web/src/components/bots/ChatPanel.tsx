import { isCodingAgent, type EnvironmentId, type ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon, MessageCircleIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { isStrayEscape } from "~/lib/escapeKey";
import { useEnvironment } from "~/state/environments";
import { MessengerSwitch } from "./MessengerSwitch";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel } from "./botPanel";
import { activeTeam, closeChatPanel, type useChatPanel } from "./chatDock";
import { useBots, useOpenBotHome, useBotWrite } from "./useBots";

export function ChatPanel({
  panel,
  overlay,
  environmentId,
  projectId,
}: {
  panel: NonNullable<ReturnType<typeof useChatPanel>>;
  overlay: boolean;
  environmentId: EnvironmentId;
  projectId: ProjectId | undefined;
}) {
  const gt = useGT();
  const { data, manage } = useBots(environmentId);
  const openHome = useOpenBotHome(environmentId);
  const policy =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botDelegationPolicy;
  const write = useBotWrite(environmentId);
  const close = useRef<HTMLButtonElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Move keyboard focus out of the covered conversation and return it to the opener.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus({ preventScroll: true });
    return () => {
      if (
        opener?.isConnected &&
        (!document.activeElement || document.activeElement === document.body)
      )
        opener.focus({ preventScroll: true });
    };
  }, []);
  const lead = manage && data?.bots.find((item) => item.id === panel.leadId && item.enabled);
  const members = activeTeam(data?.teammates, panel.leadId);
  const team = {
    environmentId,
    memberOf: panel.leadId,
    docked: true,
    ...(projectId && { projectId }),
  };
  const title = lead ? gt("{name}’s team", { name: lead.name }) : gt("Team");
  return (
    <aside
      data-chat-panel={panel.kind}
      data-overlay={overlay || undefined}
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || isStrayEscape(event.nativeEvent))
          return;
        event.preventDefault();
        event.stopPropagation();
        closeChatPanel();
      }}
    >
      <div className="messenger-panel-bar">
        <h2 className="min-w-0 flex-1 truncate" dir="auto">
          {title}
        </h2>
        <button
          ref={close}
          type="button"
          className="messenger-icon"
          aria-label={gt("Close")}
          onClick={closeChatPanel}
        >
          <XIcon size={17} />
        </button>
      </div>
      <div className="messenger-panel-body">
        {!lead ? (
          <p role="status">{gt("Bot unavailable")}</p>
        ) : (
          <>
            <div className="team-owner">
              <BotAvatar avatar={lead} size={36} />
              <div className="min-w-0">
                <h2 className="truncate" dir="auto">
                  {lead.name}
                </h2>
                <div className="messenger-note">
                  {isCodingAgent(lead) ? gt("Coding agent") : gt("Bot")}
                  {members.length > 0 && <> · {gt("Lead")}</>}
                </div>
              </div>
            </div>
            <p className="messenger-note">
              {gt("These teammates work only for {name}. Each has private memory and chats.", {
                name: lead.name,
              })}
            </p>
            <h3>
              {gt("Teammates")} <span>{members.length}</span>
            </h3>
            {members.map((member) => (
              <div className="team-person" key={member.id}>
                <button
                  className="messenger-list-item"
                  type="button"
                  aria-label={gt("Manage {name}", { name: member.name })}
                  onClick={() => openBotPanel({ ...team, botId: member.id })}
                >
                  <BotAvatar avatar={member} size={30} />
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate" dir="auto">
                      {member.name}
                    </strong>
                    <span className="messenger-menu-detail">
                      {isCodingAgent(member) ? gt("Coding agent") : gt("Bot")} ·{" "}
                      {member.membership.role}
                    </span>
                  </span>
                  <ChevronRightIcon size={14} />
                </button>
                <button
                  className="messenger-icon"
                  type="button"
                  aria-label={gt("Open {name} chat", { name: member.name })}
                  onClick={() =>
                    isCodingAgent(member)
                      ? openBotPanel({ environmentId, newChatFor: member.id })
                      : void openHome(member)
                  }
                >
                  <MessageCircleIcon size={17} />
                </button>
              </div>
            ))}
            <button className="add-person" type="button" onClick={() => openBotPanel(team)}>
              <PlusIcon size={15} />
              {gt("Add teammate")}
            </button>
            {policy && isCodingAgent(lead) && (
              <div className="mt-2.5 border-t border-(--chat-line) pt-3.25">
                <MessengerSwitch
                  label={gt("Automatic delegation")}
                  detail={gt("Use this team or start a temporary subagent.")}
                  checked={lead.autoDelegate !== false}
                  disabled={write.saving}
                  change={(automatic) =>
                    void write.save({
                      type: "delegation",
                      id: lead.id,
                      revision: lead.revision,
                      automatic,
                    })
                  }
                />
                {write.error && (
                  <p className="messenger-note" role="alert">
                    {write.error}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
