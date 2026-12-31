import type { Teammate } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, NotebookTextIcon, XIcon } from "lucide-react";
import type { Ref } from "react";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { TeamDiscussion } from "./TeamDiscussion";
import { BotAvatar } from "./BotAvatar";
import {
  closeChatPanel,
  onPanelEscape,
  showChatPanel,
  type TeamChat,
  type useChatPanel,
} from "./chatDock";

export function TeamSidePanel({
  panel,
  conversation,
  members,
  overlay,
  close,
}: {
  panel: Extract<ReturnType<typeof useChatPanel>, { kind: "team-side" }>;
  conversation: TeamChat;
  members: readonly Teammate[];
  overlay: boolean;
  close: Ref<HTMLButtonElement>;
}) {
  const gt = useGT();
  const { ref, teamItems } = conversation;
  const { leadId, jobId, memberId } = panel;
  const found = teamItems?.find(
    (item) =>
      item.phase !== "restricted" && item.request.id === jobId && item.request.lead.id === leadId,
  );
  const job = found?.phase !== "restricted" ? found : null;
  const member = members.find((m) => m.id === memberId);
  const brief = job?.request.briefs.find((b) => b.member.id === memberId);
  const step = job?.steps.find((s) => s.memberId === memberId);
  const label =
    member && job ? gt("Side chat with {name}", { name: member.name }) : gt("Side chat");
  const status = {
    queued: gt("Queued"),
    running: gt("Working"),
    completed: gt("Finished"),
    stopped: gt("Stopped"),
    failed: gt("Failed"),
  };
  return (
    <aside
      data-chat-panel="side"
      data-overlay={overlay || undefined}
      aria-label={label}
      onKeyDown={onPanelEscape}
    >
      <div className="messenger-panel-bar side-header">
        {job && member && (
          <>
            <Menu>
              <MenuTrigger
                render={<button type="button" className="side-person" />}
                aria-label={gt("Side chats")}
              >
                <BotAvatar avatar={member} size={28} />
                <span className="min-w-0">
                  <strong className="flex items-center gap-1.5">
                    <span className="truncate">{member.name}</span>
                    <ChevronDownIcon size={13} />
                  </strong>
                  <span className="block truncate">
                    {gt("Side chat")} · {gt("{name}’s team", { name: job.plan.leadName })}
                  </span>
                </span>
              </MenuTrigger>
              <MenuPopup variant="messenger" align="start">
                {job.plan.members.map((m) => (
                  <MenuItem
                    key={m.id}
                    onClick={() => showChatPanel(ref, { ...panel, memberId: m.id })}
                  >
                    <BotAvatar avatar={members.find((user) => user.id === m.id) ?? "Sunny"} />
                    {m.name}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
            <button
              type="button"
              className="messenger-icon panel-back"
              aria-label={gt("Memory")}
              onClick={() => showChatPanel(ref, { kind: "team", leadId, memberId })}
            >
              <NotebookTextIcon size={17} />
            </button>
          </>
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
      {job && member && brief && step ? (
        <>
          <button
            type="button"
            className="side-task"
            onClick={() => showChatPanel(ref, { kind: "team", leadId, memberId })}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                {job.plan.projectTitle && member.kind === "coding"
                  ? `${job.plan.projectTitle} · ${brief.text}`
                  : brief.text}
              </span>
              <span className="side-state">
                <span
                  data-working={step.phase === "running" || step.phase === "completed" || undefined}
                />
                {status[step.phase]} ·{" "}
                {member.kind === "coding" ? gt("Read-only") : gt("Draft only")}
              </span>
            </span>
            <ChevronRightIcon size={15} className="shrink-0" />
          </button>
          <TeamDiscussion
            key={JSON.stringify([ref.environmentId, job.plan.fingerprint, member.id])}
            environmentId={ref.environmentId}
            job={job}
            member={member}
            step={step}
            label={label}
            brief={brief.text}
            destination={
              job.request.threadId === null
                ? job.plan.leadName
                : [conversation.projectName, conversation.title].filter(Boolean).join(" · ")
            }
          />
        </>
      ) : (
        <p role="status" className="messenger-note p-4">
          {gt("Bot unavailable")}
        </p>
      )}
    </aside>
  );
}
