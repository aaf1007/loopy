import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  BotDocument,
  BotMemoryActivity,
  BotNote,
  ProjectId,
  RunId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { NotebookTextIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { showChatPanel, type MemoryAction } from "./chatDock";
import { useChatNotice } from "./useChatNotice";
import { receiptNote } from "./receiptNote";
import { useBotWrite } from "./useBots";

type RecordNote = (version: string, action: MemoryAction) => void;

export function useMemoryReceipt({
  thread,
  botId,
  project,
  runId,
  withHistory,
}: {
  thread: ScopedThreadRef;
  botId: string | undefined;
  project: { id: ProjectId; title: string } | null;
  runId: RunId | null;
  withHistory: boolean;
}) {
  const history = useEnvironmentQuery(
    withHistory && botId && runId
      ? serverEnvironment.botsLastTurn({
          environmentId: thread.environmentId,
          input: { threadId: thread.threadId, historyFor: botId },
        })
      : null,
  );
  const gt = useGT();
  const [saved, setSaved] = useState<{
    key: string;
    version: string;
    action: MemoryAction;
  } | null>(null);
  const key = botId && JSON.stringify([scopedThreadKey(thread), botId, runId]);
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
  const name = note?.projectId && project ? project.title : profile?.name;
  const { announce, notice } = useChatNotice(
    !note || !name
      ? null
      : saved?.action === "restore"
        ? gt("Memory restored")
        : saved?.action === "forget"
          ? gt("Memory removed")
          : gt("Saved for {name}", { name }),
  );
  const record: RecordNote = (version, action) => {
    if (!key) return;
    setSaved({ key, version, action });
    announce(version + action);
  };
  return {
    record,
    changes:
      withHistory && botId && history.isSuccess && !history.error && history.data?.id === botId
        ? history.data.memoryChanges
        : undefined,
    removedNote: note?.status === "archived" ? note.version : null,
    receipt:
      profile && note && name ? (
        <>
          <MemoryReceipt
            key={note.version}
            profile={profile}
            note={note}
            thread={thread}
            name={name}
            record={record}
          />
          {notice}
        </>
      ) : null,
  };
}

export function MemoryChangeLine({ change }: { change: BotMemoryActivity }) {
  const gt = useGT();
  const label =
    change.action === "restore"
      ? gt("Memory restored")
      : change.action === "forget"
        ? gt("Memory removed")
        : gt("Memory updated");
  return (
    <div className="messenger-note flex items-center gap-1.75 px-2 pt-2.5">
      <NotebookTextIcon size={14} />
      {label}
    </div>
  );
}

function MemoryReceipt({
  profile,
  note,
  thread,
  name,
  record,
}: {
  profile: BotDocument;
  note: BotNote;
  thread: ScopedThreadRef;
  name: string;
  record: RecordNote;
}) {
  const gt = useGT();
  const { save, saving, error } = useBotWrite(thread.environmentId);
  const active = note.status === "active";
  return (
    <div className="messenger-note memory-receipt flex flex-wrap items-center gap-1.75 px-2">
      <NotebookTextIcon size={14} />
      <span role="status">{active ? gt("Saved for {name}", { name }) : gt("Memory removed")}</span>
      <button
        type="button"
        disabled={saving}
        onClick={async () => {
          const action = active ? "forget" : "restore";
          const result = await save({
            type: "memory",
            id: profile.id,
            revision: profile.revision,
            change: { action, version: note.version },
          });
          if (result) record(note.version, action);
        }}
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
