import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import { assignmentChatKey, type AssignmentChat, type Teammate } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, NotebookTextIcon, XIcon } from "lucide-react";
import { useState, type Ref } from "react";
import { isStrayEscape } from "~/lib/escapeKey";
import { useRightPanelStore } from "~/rightPanelStore";
import { SideDirectory, assignmentText, useAssignmentStatus } from "./SideDirectory";
import { SideConversation } from "./SideConversation";
import { BotAvatar } from "./BotAvatar";
import { assignmentTarget, closeChatPanel, showChatPanel, type TeamChat } from "./chatDock";

export function SidePanel({
  target,
  conversation,
  overlay,
  lead,
  members,
  close,
}: {
  target: AssignmentChat;
  conversation: TeamChat;
  overlay: boolean;
  lead: string;
  members: readonly Teammate[];
  close: Ref<HTMLButtonElement>;
}) {
  const gt = useGT();
  const { assignment } = target;
  const { ref, projectName, agents } = conversation;
  const [listing, setListing] = useState(false);
  const find = (id?: string) =>
    members.find((member) => member.membership.leadId === assignment.lead.id && member.id === id);
  const member = find(assignment.member?.id);
  const name = assignment.member?.name ?? gt("Subagent");
  const current = agents.find((task) => {
    if (task.id !== target.taskId || task.threadId !== ref.threadId) return false;
    const link = assignmentTarget(task);
    return link && assignmentChatKey(link) === assignmentChatKey(target);
  });
  const active = current && isActiveSubagentStatus(current.status);
  const label = gt("Side chat with {name}", { name });
  const status = useAssignmentStatus();
  const available = lead && current;
  return (
    <aside
      data-chat-panel="side"
      data-overlay={overlay || undefined}
      aria-label={label}
      onKeyDown={(event) => {
        if (
          listing ||
          event.key !== "Escape" ||
          event.defaultPrevented ||
          isStrayEscape(event.nativeEvent)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        closeChatPanel();
      }}
    >
      <div className="messenger-panel-bar side-header">
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={listing}
          aria-label={gt("Side chats")}
          className="side-person"
          onClick={() => setListing(true)}
        >
          <BotAvatar avatar={member ?? "Sunny"} size={28} />
          <span className="min-w-0">
            <strong className="flex items-center gap-1.5">
              <span dir="auto" className="truncate">
                {name}
              </span>
              <ChevronDownIcon size={13} />
            </strong>
            <span className="block truncate">
              {gt("Side chat")} ·{" "}
              {assignment.member && lead
                ? gt("{name}’s team", { name: lead })
                : gt("Temporary subagent")}
            </span>
          </span>
        </button>
        {listing && <SideDirectory parent={ref} close={() => setListing(false)} />}
        {member?.enabled && (
          <button
            type="button"
            className="messenger-icon panel-back"
            aria-label={gt("Memory")}
            onClick={() =>
              showChatPanel(ref, { kind: "team", leadId: assignment.lead.id, memberId: member.id })
            }
          >
            <NotebookTextIcon size={17} />
          </button>
        )}
        <button
          ref={close}
          type="button"
          className="messenger-icon"
          aria-label={gt("Close side chat")}
          onClick={closeChatPanel}
        >
          <XIcon size={17} />
        </button>
      </div>
      {!available ? (
        <p className="messenger-note p-4" role="status">
          {gt("Bot unavailable")}
        </p>
      ) : (
        <>
          <button
            className="side-task"
            type="button"
            onClick={() => useRightPanelStore.getState().openThread(ref, target.childThreadId)}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                {projectName && projectName + " · "}
                {current.title || assignmentText(current.prompt)}
              </span>
              <span className="side-state">
                <span data-working={active || current.status === "completed" || undefined} />
                {status(current.status)} · {gt("Separate working copy")}
              </span>
            </span>
            <ChevronRightIcon size={15} />
          </button>
          <SideConversation
            key={JSON.stringify([ref.environmentId, assignmentChatKey(target)])}
            conversation={conversation}
            target={target}
            pausedRunId={current.botPause?.runId}
            member={member?.enabled ? member : undefined}
            lead={lead}
            name={name}
            label={label}
            destination={[projectName, conversation.title].filter(Boolean).join(" · ")}
            opening={assignmentText(current.prompt) || current.title || name}
          />
        </>
      )}
    </aside>
  );
}
