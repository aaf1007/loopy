import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type { AssignmentChat, Teammate, OrchestrationV2TurnItemStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  NotebookTextIcon,
  XIcon,
} from "lucide-react";
import type { Ref } from "react";
import { isStrayEscape } from "~/lib/escapeKey";
import { useRightPanelStore } from "~/rightPanelStore";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SideConversation } from "./SideConversation";
import { BotAvatar } from "./BotAvatar";
import { closeChatPanel, showChatPanel, useOpenAssignment, type TeamChat } from "./chatDock";

function assignmentText(prompt: string) {
  return prompt.replace(/^Act as the \w+ sub-agent for this task\.\n\n/, "");
}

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
  const open = useOpenAssignment(ref);
  const find = (id?: string) =>
    members.find((member) => member.membership.leadId === assignment.lead.id && member.id === id);
  const member = find(assignment.member?.id);
  const name = assignment.member?.name ?? gt("Subagent");
  const options = agents
    .filter(
      (task) =>
        task.origin === "app_owned" &&
        task.threadId === ref.threadId &&
        task.childThreadId &&
        task.runId &&
        task.botAssignment?.lead.id === assignment.lead.id &&
        task.botAssignment.projectId === assignment.projectId,
    )
    .reverse();
  const current = options.find(
    (task) =>
      task.id === target.taskId &&
      task.childThreadId === target.childThreadId &&
      task.runId === target.runId,
  );
  const active = current && isActiveSubagentStatus(current.status);
  const label = gt("Side chat with {name}", { name });
  const status = (value: OrchestrationV2TurnItemStatus) => {
    switch (value) {
      case "pending":
        return gt("Pending");
      case "running":
        return gt("Working");
      case "waiting":
        return gt("Waiting");
      case "completed":
        return gt("Finished");
      case "cancelled":
      case "interrupted":
        return gt("Stopped");
      case "failed":
        return gt("Failed");
      case "idle":
        return gt("Idle");
    }
  };
  const available = lead && current;
  return (
    <aside
      data-chat-panel="side"
      data-overlay={overlay || undefined}
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || isStrayEscape(event.nativeEvent))
          return;
        event.preventDefault();
        event.stopPropagation();
        closeChatPanel();
      }}
    >
      <div className="messenger-panel-bar side-header">
        <Menu>
          <MenuTrigger
            aria-label={gt("Side chats")}
            render={<button type="button" className="side-person" />}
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
          </MenuTrigger>
          <MenuPopup variant="messenger" align="start" sideOffset={7}>
            {options.map((task) => {
              const person = task.botAssignment?.member;
              const selected = task.id === target.taskId;
              return (
                <MenuItem
                  key={task.id}
                  onClick={() => open(task)}
                  aria-current={selected ? "page" : undefined}
                >
                  <BotAvatar avatar={find(person?.id) ?? "Sunny"} size={27} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {person?.name ?? gt("Subagent")} · {task.title || assignmentText(task.prompt)}
                    </span>
                    <span className="messenger-menu-detail">
                      {status(task.status)} · {projectName}
                    </span>
                  </span>
                  {selected && <CheckIcon />}
                </MenuItem>
              );
            })}
          </MenuPopup>
        </Menu>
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
            environmentId={ref.environmentId}
            target={target}
            member={member?.enabled ? member : undefined}
            lead={lead}
            name={name}
            label={label}
            destination={[projectName, conversation.title].filter(Boolean).join(" · ")}
            opening={current.result || current.progress || assignmentText(current.prompt)}
          />
        </>
      )}
    </aside>
  );
}
