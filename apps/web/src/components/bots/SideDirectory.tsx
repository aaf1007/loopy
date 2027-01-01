import { useAtomValue } from "@effect/atom-react";
import {
  assignmentChatKey,
  type AssignmentChat,
  type NodeId,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
  type Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { useProject } from "~/state/entities";
import { environmentThreadDetails } from "~/state/threads";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { BotAvatar } from "./BotAvatar";
import { useAgentChats, useNavigateAgentChat } from "./AgentChats";
import {
  activeTeam,
  assignmentTarget,
  showChatPanel,
  useChatPanel,
  useOpenAssignment,
} from "./chatDock";
import { useSideDraft } from "./sideDraft";
import { useBots } from "./useBots";

export function assignmentText(prompt: string) {
  return prompt.replace(/^Act as the \w+ sub-agent for this task\.\n\n/, "");
}

export function useAssignmentStatus() {
  const gt = useGT();
  return (task: OrchestrationV2Subagent) => {
    if (task.botResultBlocked) return gt("Access changed");
    switch (task.status) {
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
}

type Entry = { task: OrchestrationV2Subagent; target: AssignmentChat };

function AssignmentOption({
  entry,
  parent,
  member,
  selected,
  project,
  choose,
}: {
  entry: Entry;
  parent: ScopedThreadRef;
  member: Teammate | undefined;
  selected: boolean;
  project: string | undefined;
  choose: () => void;
}) {
  const { task, target } = entry;
  const gt = useGT();
  const [draft] = useSideDraft(parent.environmentId, target);
  const status = useAssignmentStatus();
  const update =
    task.status === "running" && task.progress
      ? assignmentText(task.progress).replace(/\s+/gu, " ").trim()
      : "";
  const progress =
    update && update !== task.title && update !== assignmentText(task.prompt)
      ? update.slice(0, 160)
      : null;
  const detail =
    !task.botResultBlocked && draft?.text.trim() ? gt("Draft") : progress || status(task);
  return (
    <button
      type="button"
      className="messenger-list-item"
      aria-current={selected ? "page" : undefined}
      onClick={choose}
    >
      <BotAvatar avatar={member ?? "Sunny"} size={27} />
      <span className="min-w-0 flex-1">
        <span className="block truncate" dir="auto">
          {target.assignment.member?.name ?? gt("Subagent")} ·{" "}
          {task.title || assignmentText(task.prompt)}
        </span>
        <span className="mt-0.5 block truncate text-xs text-(--chat-faint)">
          {[detail, project].filter(Boolean).join(" · ")}
        </span>
      </span>
      {selected ? (
        <CheckIcon size={15} className="text-(--chat-faint)" />
      ) : (
        <ChevronRightIcon size={14} className="text-(--chat-faint)" />
      )}
    </button>
  );
}

const heading =
  "mx-2.5 flex min-h-6.75 items-center pb-1.5 text-xs font-extrabold text-(--chat-faint)";

export function SideDirectory({
  parent,
  group,
  close,
}: {
  parent: ScopedThreadRef;
  group?: readonly NodeId[];
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId } = parent;
  const { data, manage } = useBots(environmentId);
  const state = useAtomValue(environmentThreadDetails.threadAtom(parent), (v) => v?.projection);
  const chat = state?.thread;
  const project = useProject(chat ? { environmentId, projectId: chat.projectId } : null);
  const lead = manage
    ? data?.bots.find((person) => person.id === chat?.bot?.id && person.enabled)
    : undefined;
  const members = lead ? activeTeam(data?.teammates, lead.id) : [];
  const panel = useChatPanel(parent);
  const selected = panel?.kind === "side" ? assignmentChatKey(panel.target) : null;
  const open = useOpenAssignment(parent);
  const groups = new Map<string, Entry[]>();
  for (const task of state?.subagents ?? []) {
    if (!lead || task.threadId !== parent.threadId || (group && !group.includes(task.id))) continue;
    const target = assignmentTarget(task);
    if (
      !target ||
      target.assignment.lead.id !== lead.id ||
      target.assignment.projectId !== chat?.projectId
    )
      continue;
    const entries = groups.get(target.runId) ?? [];
    entries.push({ task, target });
    groups.set(target.runId, entries);
  }
  const chatsFor = useAgentChats(environmentId, { includeHomes: true });
  const navigate = useNavigateAgentChat();
  const direct = group
    ? []
    : members.flatMap((member) =>
        chatsFor(member)
          .filter((item) => item.projectId === chat?.projectId)
          .map((item) => ({ item, member })),
      );
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogPopup variant="messenger">
        <DialogTitle>{gt("Side chats")}</DialogTitle>
        <div className="messenger-dialog-body messenger-creation">
          {[...groups.entries()].reverse().map(([id, entries]) => (
            <div key={id}>
              <div className={heading}>
                <span className="truncate" dir="auto">
                  {[project?.title, chat?.title].filter(Boolean).join(" · ")}
                </span>
              </div>
              {entries.map((entry) => (
                <AssignmentOption
                  key={entry.task.id}
                  entry={entry}
                  parent={parent}
                  member={members.find((m) => m.id === entry.target.assignment.member?.id)}
                  selected={selected === assignmentChatKey(entry.target)}
                  project={project?.title}
                  choose={() => {
                    close();
                    open(entry.task);
                  }}
                />
              ))}
            </div>
          ))}
          {direct.length > 0 && (
            <div>
              <div className={heading}>{gt("Direct chats")}</div>
              {direct.map(({ item, member }) => (
                <button
                  type="button"
                  className="messenger-list-item"
                  key={item.ref.threadId}
                  onClick={() => {
                    close();
                    void navigate(item);
                  }}
                >
                  <BotAvatar avatar={member} size={27} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {member.name} · {item.title || gt("New chat")}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-(--chat-faint)">
                      {item.draftId ? gt("Draft") : gt("Private")} · {item.project}
                    </span>
                  </span>
                  <ChevronRightIcon size={14} className="text-(--chat-faint)" />
                </button>
              ))}
            </div>
          )}
          {!lead && <p className="messenger-note">{gt("Bot unavailable")}</p>}
          {lead && !group && (
            <button
              type="button"
              onClick={() => {
                close();
                showChatPanel(parent, { kind: "team", leadId: lead.id });
              }}
              className="flex min-h-8.5 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-(--chat-field) px-3.5 py-1.75 text-caption font-extrabold hover:bg-(--chat-press)"
            >
              <span className="flex -space-x-0.5">
                {members.slice(0, 3).map((member) => (
                  <BotAvatar key={member.id} avatar={member} size={18} />
                ))}
              </span>
              <span className="truncate">{gt("{name}’s team", { name: lead.name })}</span>
              <ChevronRightIcon size={14} />
            </button>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
