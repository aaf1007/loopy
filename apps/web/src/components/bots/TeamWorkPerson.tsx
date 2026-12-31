import { useGT } from "gt-react";
import { CheckIcon, MessageCircleIcon, PlayIcon, SquareIcon, XIcon } from "lucide-react";
import type { ComponentProps } from "react";
import type { TeamStep } from "@t3tools/contracts";
import { BotAvatar } from "./BotAvatar";

export function TeamWorkPerson({
  avatar,
  name,
  task,
  status,
  state,
  pending,
  open,
  chat,
  restart,
  stop,
}: {
  avatar: ComponentProps<typeof BotAvatar>["avatar"];
  name: string;
  task: string;
  status: string;
  state: TeamStep["phase"];
  pending: boolean;
  open: (() => void) | undefined;
  chat: { selected: boolean; toggle: () => void } | undefined;
  restart?: () => void;
  stop: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <div className="flex items-center gap-1 pe-1.25">
      <button
        type="button"
        className="team-work-detail"
        disabled={!open}
        onClick={open}
        aria-label={`${name} · ${task} · ${status}`}
      >
        <span className="relative grid size-8 shrink-0 place-items-center">
          <BotAvatar avatar={avatar} size={27} />
          <span className="team-work-signal" data-state={state}>
            {state === "completed" ? (
              <CheckIcon size={9} strokeWidth={3} />
            ) : (
              state === "failed" && <XIcon size={9} />
            )}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate team-work-name">{name}</span>
          <span className="mt-0.5 block truncate team-work-task text-(--chat-sub)">
            {state === "failed" ? status : task}
          </span>
        </span>
      </button>
      {chat && (
        <button
          type="button"
          className="team-work-chat"
          aria-pressed={chat.selected}
          onClick={chat.toggle}
          aria-label={`${gt("Open side chat")} · ${name} · ${task}`}
        >
          <MessageCircleIcon size={15} />
          <span>{gt("Chat")}</span>
        </button>
      )}
      {restart && (
        <button
          type="button"
          className="team-work-stop"
          disabled={pending}
          onClick={restart}
          aria-label={gt("Resume {title}", { title: task })}
        >
          <PlayIcon size={14} />
        </button>
      )}
      {stop && (
        <button
          type="button"
          className="team-work-stop"
          disabled={pending}
          onClick={stop}
          aria-label={`${gt("Stop")} · ${name} · ${task}`}
        >
          <SquareIcon size={12} strokeWidth={1.5} />
        </button>
      )}
    </div>
  );
}
