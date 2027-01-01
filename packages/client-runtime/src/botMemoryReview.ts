import type { BotDocument, BotNote, ProjectId, Teammate } from "@t3tools/contracts";

function comparison(text: string) {
  const value = text
    .normalize("NFC")
    .toLowerCase()
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/[.。]$/u, "");
  const field =
    /^(?:the )?(.{2,90}?)(?:\s*[:=：]\s*|\s+(?:is|are|uses?|should be|must be)\s+)(.+)$/u.exec(
      value,
    );
  const rule = /^(?:i |we )?(always|never|do not|don't)\s+(.+)$/u.exec(value);
  const preference = /^i (?:prefer|like|want)\s+.+\s+([\p{L}]{3,})$/u.exec(value);
  return { value, field: field?.[1], rule: rule?.[2], preference: preference?.[1] };
}

/** A hint for human review only. Common words alone cannot identify conflicting facts. */
export function possibleConflict(proposal: BotNote, notes: readonly BotNote[], now: number) {
  if (proposal.status !== "suggested") return;
  const next = comparison(proposal.text);
  return notes.find((note) => {
    if (
      note.status !== "active" ||
      note.projectId !== proposal.projectId ||
      (note.expiresAt && Date.parse(note.expiresAt) <= now) ||
      note.text.length > 1200
    )
      return false;
    const previous = comparison(note.text);
    if (previous.value === next.value) return false;
    return Boolean(
      (next.field && next.field === previous.field) ||
      (next.rule && next.rule === previous.rule) ||
      (next.preference && next.preference === previous.preference) ||
      (/\d/u.test(next.value) &&
        next.value.replace(/\d+/gu, "#") === previous.value.replace(/\d+/gu, "#")),
    );
  });
}

type MemberIdentity = "id" | "kind" | "membership" | "revision" | "enabled";

export function memberMemory(
  profile: Pick<BotDocument, MemberIdentity | "notes">,
  member: Pick<Teammate, MemberIdentity>,
  projectId: ProjectId | null | undefined,
  now: number,
) {
  if (
    !member.enabled ||
    !profile.enabled ||
    member.id !== profile.id ||
    member.revision !== profile.revision ||
    member.membership.leadId !== profile.membership?.leadId ||
    member.kind !== profile.kind ||
    (member.kind === "coding" ? !projectId : member.kind !== "bot" || projectId !== null)
  )
    return [];
  return profile.notes.filter(
    (note) =>
      note.projectId === projectId &&
      note.status === "active" &&
      (!note.expiresAt || Date.parse(note.expiresAt) > now),
  );
}
