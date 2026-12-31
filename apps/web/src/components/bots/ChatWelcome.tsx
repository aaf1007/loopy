import type { BotDirectory, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { AppMark } from "./AppMark";
import { openBotPanel, startCodingProject } from "./botPanel";
import { showChatPanel } from "./chatDock";

export function ChatWelcome({
  thread,
  bot,
  directory,
  start,
}: {
  thread: ScopedThreadRef;
  bot: { id: string; name: string };
  directory: BotDirectory;
  start: (text: string) => void;
}) {
  const gt = useGT();
  const { environmentId } = thread;
  const plan = gt("Help me plan my week");
  const research = gt("Help me research something");
  const choices = [
    { label: plan, choose: () => start(plan) },
    { label: research, choose: () => start(research) },
    {
      label: gt("Start a coding project"),
      choose: () => startCodingProject(environmentId, directory),
    },
  ];
  return (
    <section
      className="flex flex-col items-start chat-welcome gap-1.75 text-(--chat-ink)"
      aria-label={bot.name}
    >
      <div data-chat-stamp className="-mb-1.75 w-full text-center text-xs">
        {gt("Today")}
      </div>
      <p className="max-w-(--chat-limit) bg-(--chat-tile) text-pretty wrap-anywhere">
        {gt("Hi, I’m {name}. What can I take off your plate?", { name: bot.name })}
      </p>
      <div className="chat-starters w-[min(88%,490px)] bg-(--chat-tile) px-2.75 pt-3.75 pb-2.5 @max-[30rem]/messenger:w-full">
        <strong className="mx-1 mb-2.25 block">{gt("Where should we start?")}</strong>
        {choices.map(({ label, choose }, i) => (
          <button
            type="button"
            className="flex min-h-10 w-full cursor-pointer items-center gap-2.5 px-1.25 py-1.5 text-start hover:bg-(--chat-hover)"
            key={label}
            onClick={choose}
          >
            <span
              className="grid size-5.5 shrink-0 place-items-center bg-(--chat-hover) text-xs text-(--chat-sub)"
              aria-hidden="true"
            >
              {String.fromCharCode(65 + i)}
            </span>
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2.25 *:flex *:min-h-7.25 *:cursor-pointer *:items-center *:gap-1.5 *:rounded-full *:bg-(--chat-field) *:px-2.75 *:py-1.25 *:text-xs *:font-semibold *:hover:bg-(--chat-press)">
        <button
          type="button"
          onClick={() =>
            showChatPanel(thread, { kind: "profile", leadId: bot.id, section: "apps" })
          }
        >
          <AppMark app="gmail" size={15} />
          {gt("Connect apps")}
        </button>
        <button type="button" onClick={() => openBotPanel({ environmentId })}>
          <PlusIcon size={14} />
          {gt("Create a bot or agent")}
        </button>
      </div>
    </section>
  );
}
