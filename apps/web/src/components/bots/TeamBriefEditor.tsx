import {
  MAX_TEAM_BRIEFS,
  MAX_TEAM_BRIEF_LENGTH,
  type TeamBrief,
  type Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, LockKeyholeIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { BotAvatar } from "./BotAvatar";

function initialSelection(members: readonly Teammate[]) {
  return new Set(
    (["coding", "bot"] as const).flatMap((kind) => {
      const member = members.find((m) => m.kind === kind);
      return member ? [member.id] : [];
    }),
  );
}

export function TeamBriefEditor({
  lead,
  members,
  projectPicker,
  initial,
  projectName,
  close,
  review,
}: {
  lead: string;
  members: readonly Teammate[];
  projectPicker?: ReactNode;
  initial?: readonly TeamBrief[];
  projectName: string | undefined;
  close: () => void;
  review: (briefs: readonly TeamBrief[], needsProject: boolean) => void;
}) {
  const gt = useGT();
  const [selected, setSelected] = useState(() =>
    initial
      ? new Set(
          initial.filter((b) => members.some((m) => m.id === b.member.id)).map((b) => b.member.id),
        )
      : initialSelection(members),
  );
  const [texts, setTexts] = useState<Record<string, string>>(() =>
    Object.fromEntries((initial ?? []).map((brief) => [brief.member.id, brief.text])),
  );
  const chosen = members.filter(({ id }) => selected.has(id));
  const needsProject = chosen.some(({ kind }) => kind === "coding");
  const briefs = chosen.map(({ id, revision }) => ({
    member: { id, revision },
    text: texts[id]?.trim() ?? "",
  }));
  const ready =
    briefs.length > 0 && briefs.every((brief) => brief.text) && (!needsProject || projectName);

  function toggle(id: string) {
    const next = new Set(selected);
    if (!next.delete(id) && next.size < MAX_TEAM_BRIEFS) next.add(id);
    setSelected(next);
  }

  return (
    <>
      <div className="flex flex-col gap-3">
        <p className="messenger-note">
          {gt(
            "Each teammate gets one brief. {name} reviews the results. Your other chats and accounts stay private.",
            { name: lead },
          )}
        </p>
        {needsProject && projectPicker}
        <div>
          {members.map((member) => {
            const { id, name } = member;
            const active = selected.has(id);
            return (
              <div className="team-brief" key={id}>
                <button
                  type="button"
                  className="messenger-list-item"
                  aria-pressed={active}
                  disabled={!active && selected.size >= MAX_TEAM_BRIEFS}
                  onClick={() => toggle(id)}
                >
                  <BotAvatar avatar={member} size={26} />
                  <span className="min-w-0 grow">
                    <span className="block truncate">{name}</span>
                    <span className="mt-0.5 block truncate text-xs team-target text-(--chat-sub)">
                      {member.kind === "coding"
                        ? gt("Coding agent · {project} · Read only", {
                            project: projectName || gt("Project"),
                          })
                        : gt("Bot · Draft only")}
                    </span>
                  </span>
                  <span className="team-choice">{active && <CheckIcon size={13} />}</span>
                </button>
                {active && (
                  <label className="messenger-field">
                    <span className="sr-only">{gt("Assignment for {name}", { name })}</span>
                    <textarea
                      rows={2}
                      maxLength={MAX_TEAM_BRIEF_LENGTH}
                      placeholder={gt("What should {name} do?", { name })}
                      value={texts[id] ?? ""}
                      onChange={(event) => setTexts({ ...texts, [id]: event.target.value })}
                    />
                  </label>
                )}
              </div>
            );
          })}
        </div>
        <div className="messenger-note flex items-center gap-2.25">
          <LockKeyholeIcon className="shrink-0" size={14} />
          {gt("No file edits, sends or publishing.")}
        </div>
      </div>
      <div className="messenger-actions">
        <button type="button" onClick={close}>
          {gt("Cancel")}
        </button>
        <button
          type="button"
          className="messenger-solid"
          disabled={!ready}
          onClick={() => review(briefs, needsProject)}
        >
          {gt("Share & start")}
        </button>
      </div>
    </>
  );
}
