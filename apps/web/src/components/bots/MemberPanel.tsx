import { isCodingAgent, type Teammate } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronRightIcon,
  LockKeyholeIcon,
  MessageCircleIcon,
  PencilIcon,
  Settings2Icon,
} from "lucide-react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAgentChats, useNavigateAgentChat } from "./AgentChats";
import { memberWork, useOpenAssignment, type TeamChat } from "./chatDock";
import { MemberNotes } from "./MemberNotes";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel, type BotPanel } from "./botPanel";

export function MemberPanel({
  lead,
  member,
  team,
  conversation,
  chat,
  remove,
  saving,
  error,
}: {
  lead: string;
  member: Teammate;
  team: BotPanel;
  conversation: TeamChat;
  chat: (member: Teammate) => void;
  remove: () => void;
  saving: boolean;
  error: string;
}) {
  const gt = useGT();
  const { environmentId } = team;
  const openAssignment = useOpenAssignment(conversation.ref);
  const query = useEnvironmentQuery(
    serverEnvironment.botsGet({
      environmentId,
      input: { id: member.id, leadId: member.membership.leadId },
    }),
  );
  const profile =
    query.isSuccess &&
    !query.error &&
    query.data?.id === member.id &&
    query.data.membership?.leadId === member.membership.leadId &&
    query.data.enabled
      ? query.data
      : null;
  const chats = useAgentChats(environmentId, { includeHomes: true }).get(member.id) ?? [];
  const open = useNavigateAgentChat();
  const history = [
    ...memberWork(conversation, member).map((task) => ({
      key: task.id,
      title: task.title || task.prompt,
      detail: [conversation.projectName, conversation.title].filter(Boolean).join(" · "),
      select: () => openAssignment(task),
    })),
    ...chats.map((chat) => ({
      key: chat.ref.threadId,
      title: chat.title,
      detail: chat.project,
      select: () => void open(chat),
    })),
  ];
  const target = { ...team, botId: member.id };
  return (
    <>
      <div className="messenger-panel-body">
        <div className="team-owner">
          <BotAvatar avatar={member} size={38} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate" dir="auto">
              {member.name}
            </h2>
            <div className="messenger-note">
              {isCodingAgent(member) ? gt("Coding agent") : gt("Bot")} · {member.membership.role}
            </div>
          </div>
          <button
            className="messenger-icon"
            type="button"
            aria-label={gt("Edit {name}", { name: member.name })}
            onClick={() => openBotPanel(target)}
          >
            <PencilIcon size={16} />
          </button>
        </div>
        {profile ? (
          <>
            <p className="messenger-note max-h-36 overflow-auto whitespace-pre-wrap" dir="auto">
              {profile.soul}
            </p>
            <MemberNotes team={team} lead={lead} profile={profile} member={member} />
          </>
        ) : (
          <p className="messenger-note" role="status">
            {query.error ? gt("Bot unavailable") : gt("Loading…")}
          </p>
        )}
        <h3>{gt("Chats")}</h3>
        {history.map((item) => (
          <button
            type="button"
            key={item.key}
            className="messenger-list-item"
            onClick={item.select}
          >
            <MessageCircleIcon size={16} />
            <span className="min-w-0 flex-1">
              <span className="block truncate" dir="auto">
                {item.title || gt("New chat")}
              </span>
              <span className="block truncate text-xs text-(--chat-faint)" dir="auto">
                {item.detail}
              </span>
            </span>
            <ChevronRightIcon size={14} className="text-(--chat-faint)" />
          </button>
        ))}
        {!history.length && <p className="messenger-note">{gt("No chats yet.")}</p>}
        <div className="messenger-note mt-4 border-t border-(--chat-line) pt-4">
          <div className="flex items-center gap-2">
            <Settings2Icon size={15} />
            {member.modelSelection?.model ?? gt("Default model")}
          </div>
          <div className="mt-1.75 flex items-center gap-2">
            <LockKeyholeIcon size={15} />
            {gt("No connected apps")}
          </div>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={remove}
          className="mt-3.75 cursor-pointer rounded-full p-1.75 text-caption font-semibold text-(--chat-red) hover:bg-(--chat-hover) disabled:opacity-50"
        >
          {gt("Remove from team")}
        </button>
        {error && (
          <p className="messenger-note" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="messenger-panel-footer">
        <button
          type="button"
          className="messenger-solid"
          disabled={saving}
          onClick={() => chat(member)}
        >
          <MessageCircleIcon size={16} />
          <span className="truncate">{gt("Message {name}", { name: member.name })}</span>
        </button>
      </div>
    </>
  );
}
