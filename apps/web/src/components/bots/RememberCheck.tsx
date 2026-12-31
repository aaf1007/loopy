import type { BotIdentity } from "@t3tools/client-runtime/bot-jobs";
import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BookmarkIcon, CheckIcon } from "lucide-react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useBots, useBotWrite } from "./useBots";

export type CheckDestination = {
  agent: BotIdentity;
  project: string;
  projectId: ProjectId;
  chat: ScopedThreadRef;
};

// A terminal invocation can include local paths, environment values or authentication flags.
function portableCheck(command: string) {
  if (command.length > 200 || /[\r\n]/.test(command)) return false;
  const match = command.match(
    /^(?:(?:npm|pnpm|yarn|vp|bun) (?:run )?test|node --test|(?:python3? -m )?pytest|(?:go|cargo|swift) test|vitest(?: run)?)(?: (.+))?$/,
  );
  if (!match) return false;
  return (
    !match[1] ||
    match[1]
      .split(" ")
      .every((file) =>
        /^(?:\.\/)?(?:\w[\w-]*\/)*\w[\w.-]*\.(?:[cm]?[tj]sx?|py|go|rs|swift)$/.test(file),
      )
  );
}

export function RememberCheck({
  destination,
  command,
}: {
  destination: CheckDestination;
  command: string;
}) {
  const gt = useGT();
  const {
    agent,
    projectId,
    project,
    chat: { environmentId, threadId },
  } = destination;
  const { manage } = useBots(environmentId);
  const write = useBotWrite(environmentId);
  const leadId = agent.membership?.leadId;
  const enabled = agent.enabled && manage && portableCheck(command);
  const profile = useEnvironmentQuery(
    enabled
      ? serverEnvironment.botsGet({
          environmentId,
          input: { id: agent.id, ...(leadId && { leadId }) },
        })
      : null,
  );
  const bot = profile.data;
  if (
    !enabled ||
    !profile.isSuccess ||
    profile.error ||
    !bot?.enabled ||
    bot.id !== agent.id ||
    bot.membership?.leadId !== leadId
  )
    return null;

  const sourceThreadId = leadId ? null : threadId;
  const note = bot.notes.find(
    (note) => note.projectId === projectId && note.status === "active" && note.text === command,
  );
  const elsewhere = note && note.sourceThreadId !== sourceThreadId;
  return (
    <div className="mt-2 flex flex-col gap-2.75 border-t border-(--chat-line) pt-4.5">
      <h3 className="text-sm font-semibold">{gt("Remember this check?")}</h3>
      <p className="text-xs leading-normal text-(--chat-sub)">
        {gt(
          "Include this command in future {project} chats with {name}. Running it still needs the usual permissions.",
          { project, name: agent.name },
        )}
      </p>
      <button
        type="button"
        className="flex min-h-8.5 cursor-pointer items-center justify-center gap-2 rounded-full bg-(--chat-hover) px-2 py-1.5 font-semibold hover:bg-(--chat-press) disabled:cursor-default"
        disabled={write.saving || !!elsewhere || bot.revision !== agent.revision}
        onClick={() =>
          void write.save({
            type: "memory",
            id: agent.id,
            ...(leadId && { leadId }),
            revision: bot.revision,
            change: note
              ? { action: "forget", version: note.version }
              : { action: "remember", projectId, sourceThreadId, text: command },
          })
        }
      >
        {note ? <CheckIcon size={16} /> : <BookmarkIcon size={16} />}
        {note
          ? elsewhere
            ? gt("Saved")
            : gt("Saved · Undo")
          : gt("Save for {project}", { project })}
      </button>
      {write.error && (
        <p role="alert" className="text-(--chat-red)">
          {write.error}
        </p>
      )}
    </div>
  );
}
