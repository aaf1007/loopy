import { isCodingAgent, type Teammate } from "@t3tools/contracts";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import { useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useEnvironment } from "~/state/environments";
import { ChatWorkspace, type Workspace } from "./ChatWorkspace";
import { ChatProfile } from "./ChatProfile";
import { TeamSidePanel } from "./TeamSidePanel";
import { SidePanel } from "./SidePanel";
import { MemberPanel } from "./MemberPanel";
import { MessengerSwitch } from "./MessengerSwitch";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel } from "./botPanel";
import {
  activeTeam,
  closeChatPanel,
  onPanelEscape,
  memberWork,
  useOpenAssignment,
  useSideAccess,
  type TeamChat,
  type useChatPanel,
} from "./chatDock";
import { useBots, useOpenBotHome, useBotWrite } from "./useBots";

export function ChatPanel({
  panel,
  overlay,
  conversation,
  workspace,
}: {
  workspace?: Workspace;
  panel: NonNullable<ReturnType<typeof useChatPanel>>;
  overlay: boolean;
  conversation: TeamChat;
}) {
  const gt = useGT();
  const {
    ref: { environmentId },
    projectId,
  } = conversation;
  const { data, manage, issue } = useBots(environmentId);
  const resolve = useMessages();
  const sideAccess = useSideAccess(environmentId);
  const openAssignment = useOpenAssignment(conversation.ref);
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
  const [selectedId, select] = useState<string | null>(
    panel.kind === "team" ? (panel.memberId ?? null) : null,
  );
  const selected = lead && members.find((member) => member.id === selectedId);
  const removed = data?.teammates?.filter(
    (member) => member.membership.leadId === panel.leadId && !member.enabled,
  );
  const chat = (member: Teammate) =>
    isCodingAgent(member)
      ? openBotPanel({ environmentId, newChatFor: member.id })
      : void openHome(member);
  async function toggle(member: Teammate) {
    if (
      await write.save({
        type: "enable",
        id: member.id,
        revision: member.revision,
        leadId: panel.leadId,
        enabled: !member.enabled,
      })
    )
      select(null);
  }
  function back() {
    write.reset();
    select(null);
  }
  const team = {
    environmentId,
    memberOf: panel.leadId,
    docked: true,
    ...(projectId && { projectId }),
  };
  if (panel.kind === "workspace")
    return workspace ? (
      <ChatWorkspace
        key={panel.runId ?? "latest"}
        data={workspace}
        conversation={conversation}
        selected={panel.runId}
        overlay={overlay}
        close={close}
      />
    ) : null;
  if (panel.kind === "team-side")
    return (
      <TeamSidePanel
        key={JSON.stringify([panel.jobId, panel.memberId])}
        panel={panel}
        conversation={conversation}
        members={lead ? members : []}
        overlay={overlay}
        close={close}
      />
    );
  if (panel.kind === "side")
    return (
      <SidePanel
        target={panel.target}
        conversation={conversation}
        overlay={overlay}
        close={close}
        lead={lead && sideAccess ? lead.name : ""}
        issue={issue ? resolve(issue) : null}
        members={manage ? (data?.teammates ?? []) : []}
      />
    );
  if (panel.kind === "profile" && lead && data)
    return (
      <ChatProfile
        conversation={conversation}
        section={panel.section ?? "details"}
        overlay={overlay}
        close={close}
        lead={lead}
        members={members}
        connectors={data.connectors}
      />
    );
  const title = lead ? gt("{name}’s team", { name: lead.name }) : gt("Team");
  return (
    <aside
      data-chat-panel={panel.kind}
      data-overlay={overlay || undefined}
      aria-label={title}
      onKeyDown={(event) => onPanelEscape(event, selected ? back : closeChatPanel)}
    >
      <div className="messenger-panel-bar">
        {selected && (
          <button
            type="button"
            className="messenger-icon panel-back"
            aria-label={gt("Back")}
            onClick={back}
          >
            <ArrowLeftIcon size={17} />
          </button>
        )}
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
      {selected && (
        <MemberPanel
          key={selected.id}
          lead={lead.name}
          conversation={conversation}
          team={team}
          member={selected}
          chat={chat}
          remove={() => void toggle(selected)}
          saving={write.saving}
          error={write.error}
        />
      )}
      <div className="messenger-panel-body" hidden={!!selected}>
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
                  onClick={() => {
                    write.reset();
                    select(member.id);
                  }}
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
                  onClick={() => {
                    const active = memberWork(conversation, member).find((task) =>
                      isActiveSubagentStatus(task.status),
                    );
                    if (active) openAssignment(active);
                    else chat(member);
                  }}
                >
                  <MessageCircleIcon size={17} />
                </button>
              </div>
            ))}
            <button className="add-person" type="button" onClick={() => openBotPanel(team)}>
              <PlusIcon size={15} />
              {gt("Add teammate")}
            </button>
            {removed?.map((member) => (
              <button
                key={member.id}
                className="add-person"
                type="button"
                disabled={write.saving}
                onClick={() => void toggle(member)}
              >
                <BotAvatar avatar={member} size={18} />
                <span className="truncate">{gt("Restore {name}", { name: member.name })}</span>
              </button>
            ))}
            {write.error && (
              <p className="messenger-note" role="alert">
                {write.error}
              </p>
            )}
            {!isCodingAgent(lead) && conversation.teamRequest && (
              <p className="messenger-note mt-3">
                {gt("Review what goes into a project before a coding agent starts.")}
              </p>
            )}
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
              </div>
            )}
          </>
        )}
      </div>
      {!selected && lead && conversation.teamRequest && (
        <div className="messenger-panel-footer">
          <button
            type="button"
            className="messenger-solid"
            disabled={!conversation.teamRequest.ask}
            onClick={conversation.teamRequest.ask}
          >
            <MessagesSquareIcon size={16} />
            {gt("Ask the team")}
          </button>
          {!conversation.teamRequest.ask && (
            <p className="messenger-note text-center">
              {gt("Finish or stop this task to start another.")}
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
