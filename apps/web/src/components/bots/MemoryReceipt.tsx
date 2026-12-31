import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { BotDocument, BotNote, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { NotebookTextIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { showChatPanel } from "./chatDock";
import { receiptNote } from "./receiptNote";
import { useBotWrite } from "./useBots";

export function useMemoryReceipt(
  thread: ScopedThreadRef,
  botId: string | undefined,
  project: { id: ProjectId; title: string } | null,
) {
  const [saved, setSaved] = useState<{ key: string; version: string } | null>(null);
  const key = botId && JSON.stringify([scopedThreadKey(thread), botId]);
  const version = key && saved?.key === key ? saved.version : null;
  const query = useEnvironmentQuery(
    botId && version
      ? serverEnvironment.botsGet({ environmentId: thread.environmentId, input: { id: botId } })
      : null,
  );
  const profile = query.isSuccess && !query.error ? query.data : null;
  const note =
    profile && profile.enabled && !profile.membership && profile.id === botId
      ? receiptNote(profile.notes, version, project?.id)
      : null;
  return {
    record: (version: string) => {
      if (key) setSaved({ key, version });
    },
    receipt:
      profile && note ? (
        <MemoryReceipt
          key={note.version}
          profile={profile}
          note={note}
          thread={thread}
          name={note.projectId && project ? project.title : profile.name}
        />
      ) : null,
  };
}

function MemoryReceipt({
  profile,
  note,
  thread,
  name,
}: {
  profile: BotDocument;
  note: BotNote;
  thread: ScopedThreadRef;
  name: string;
}) {
  const gt = useGT();
  const { save, saving, error } = useBotWrite(thread.environmentId);
  const active = note.status === "active";
  return (
    <div className="messenger-note flex flex-wrap items-center gap-1.75 px-2 py-1 [&_button]:cursor-pointer [&_button]:font-semibold [&_button]:text-(--chat-ink) [&_button]:underline [&_button]:underline-offset-2">
      <NotebookTextIcon size={14} />
      <span role="status">{active ? gt("Saved for {name}", { name }) : gt("Memory removed")}</span>
      <button
        type="button"
        disabled={saving}
        onClick={() =>
          void save({
            type: "memory",
            id: profile.id,
            revision: profile.revision,
            change: { action: active ? "forget" : "restore", version: note.version },
          })
        }
      >
        {active ? gt("Undo") : gt("Restore")}
      </button>
      {active && (
        <button
          type="button"
          onClick={() =>
            showChatPanel(thread, { kind: "profile", leadId: profile.id, section: "memory" })
          }
        >
          {gt("View")}
        </button>
      )}
      {error && (
        <p role="alert" className="text-(--chat-red)">
          {error}
        </p>
      )}
    </div>
  );
}
