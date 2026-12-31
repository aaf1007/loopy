import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, OrchestrationV2TurnItem, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { use } from "react";
import { SideThreadsOpenContext } from "~/hooks/useSideThreadTrigger";
import { environmentThreadDetails } from "~/state/threads";
import { BotAvatar, BotBadge } from "./BotAvatar";
import { useOpenAssignment } from "./chatDock";

type Notice = Extract<OrchestrationV2TurnItem, { type: "system_notice" }>;

export function SharedReply({
  parent,
  source,
  text,
}: {
  parent: ScopedThreadRef;
  source: NonNullable<Notice["sideShare"]>;
  text: string;
}) {
  const gt = useGT();
  const open = useOpenAssignment(parent);
  const canOpen = use(SideThreadsOpenContext);
  const task = useAtomValue(environmentThreadDetails.threadAtom(parent), (thread) =>
    thread?.projection.subagents.find(
      (agent) => agent.id === source.taskId && agent.botAssignment?.lead.id === source.leadId,
    ),
  );
  const member = task?.botAssignment?.member;
  const name = source.name ?? gt("Subagent");
  return (
    <SharedQuote
      environmentId={parent.environmentId}
      memberId={member?.id}
      name={name}
      edited={source.edited}
      text={text}
      onOpen={canOpen && task?.childThreadId ? () => open(task) : undefined}
    />
  );
}
export function SharedQuote({
  environmentId,
  memberId,
  name,
  edited,
  text,
  onOpen,
}: {
  environmentId: EnvironmentId;
  memberId: string | undefined;
  name: string;
  edited: boolean;
  text: string;
  onOpen: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <div
      data-side-share=""
      className="ms-1.5 max-w-[min(92%,455px)] border-s-2 border-(--chat-focus) py-0.5 ps-3 pe-1.5 wrap-anywhere text-foreground in-data-bot-chat:text-(--chat-ink)"
    >
      <button
        type="button"
        disabled={!onOpen}
        className="mb-1.25 flex max-w-full items-center gap-1.5 text-xs text-muted-foreground enabled:cursor-pointer enabled:hover:text-foreground in-data-bot-chat:text-(--chat-sub) in-data-bot-chat:enabled:hover:text-(--chat-ink)"
        onClick={onOpen}
      >
        {memberId ? (
          <BotBadge environmentId={environmentId} id={memberId} size={16} />
        ) : (
          <BotAvatar avatar="Sunny" size={16} />
        )}
        <span className="truncate">
          {edited
            ? gt("Shared from {name} · edited by you", { name })
            : gt("Shared from {name}", { name })}
        </span>
        {onOpen && <ChevronRightIcon size={13} className="shrink-0" />}
      </button>
      <p dir="auto" className="whitespace-pre-wrap">
        {text}
      </p>
    </div>
  );
}
