import { hasInaccessibleBriefContent } from "@t3tools/client-runtime/bot-jobs";
import type {
  BriefAccess,
  BriefAppsResult,
  BriefDecision,
  BriefDraft,
  BriefEntry,
  BriefSource,
  WeekdayPlan,
} from "@t3tools/contracts";

export type SelectedSource = BriefSource & { readGrant?: string | null };

export function withGrant(source: BriefSource, botId: string): SelectedSource {
  if (source.sample) return source;
  return {
    ...source,
    readGrant: source.readGrants?.find((grant) => grant.id === botId)?.version ?? null,
  };
}

export function reviewedSources(plan: WeekdayPlan, available: readonly SelectedSource[]) {
  const selected: SelectedSource[] = [];
  for (const ref of plan.sources) {
    const source = available.find(
      (item) =>
        !item.sample &&
        item.key === ref.key &&
        item.kind === ref.kind &&
        item.revision === ref.revision &&
        item.readGrant === (ref.grant ?? null),
    );
    if (!source) return null;
    selected.push(source);
  }
  return selected;
}

export function sameSource(a: SelectedSource, b: SelectedSource) {
  return (
    a.key === b.key &&
    a.revision === b.revision &&
    a.kind === b.kind &&
    a.account === b.account &&
    a.label === b.label &&
    a.readGrant === b.readGrant &&
    a.sample === b.sample
  );
}

export function toggleSource(selected: readonly SelectedSource[], source: SelectedSource) {
  if (selected.some((item) => sameSource(item, source)))
    return selected.filter((item) => item.key !== source.key);
  return [
    ...selected.filter((item) => item.kind !== source.kind && item.sample === source.sample),
    source,
  ];
}

export function currentSources(access: BriefAccess | null, selected: readonly BriefSource[]) {
  return selected.every(
    (item) =>
      access?.sources.some((source) => sameSource(source, item)) &&
      !(item.sample ? access.unavailable : access.google?.unavailable),
  );
}

export type ReplyEdit = {
  source: BriefSource;
  entry: string;
  version: number;
  entryRevision: number;
  calendarContext: string | undefined;
  evidence: string | null;
  text: string;
};

export function editingIds(edits: readonly ReplyEdit[], selected: readonly BriefSource[]) {
  return edits
    .filter((edit) => selected.some((item) => sameSource(item, edit.source)))
    .map((edit) => edit.entry);
}

export type AppItem = {
  source: BriefSource;
  id: string;
  entry?: BriefEntry | undefined;
  decision?: BriefDecision | undefined;
  related: { entry: BriefEntry; source: BriefSource }[];
  saved?: BriefDraft | undefined;
  edit?: ReplyEdit | undefined;
};

export function appItems(
  result: BriefAppsResult,
  access: BriefAccess | null,
  selected: readonly BriefSource[],
  edits: readonly ReplyEdit[],
): AppItem[] | null {
  if (
    !access ||
    !currentSources(access, selected) ||
    result.version !== access.version ||
    hasInaccessibleBriefContent(access, result) ||
    result.googleVersion !==
      (selected.some((item) => !item.sample) ? access.google?.version : undefined)
  )
    return null;

  const readable = selected.filter(({ key }) =>
    result.coverage.some(
      (record) =>
        record.key === key && (record.state === "checked" || record.state === "truncated"),
    ),
  );
  const find = (key: string, id: string) => {
    const source = readable.find((item) => item.key === key);
    const entry = result.entries.find((item) => item.source === key && item.id === id);
    return source && entry ? { source, entry } : null;
  };
  const items: AppItem[] = [];
  for (const decision of result.decisions) {
    const item = find(decision.source, decision.entry);
    if (!item) continue;
    const related = decision.related.flatMap((ref) => find(ref.source, ref.entry) ?? []);
    items.push({ ...item, id: decision.entry, decision, related });
  }
  const mail = readable.find((item) => item.kind === "mail");
  if (!mail) return items;
  // Checkpoints omit older messages. The host also looks up saved and actively edited replies.
  const reply = (id: string) => {
    const existing = items.find((item) => item.source === mail && item.id === id);
    if (existing) return existing;
    const row: AppItem = { source: mail, id, entry: find(mail.key, id)?.entry, related: [] };
    items.push(row);
    return row;
  };
  for (const draft of result.drafts) {
    if (draft.source.key === mail.key && draft.source.revision === mail.revision)
      reply(draft.entry).saved = draft;
  }
  for (const edit of edits) {
    if (sameSource(edit.source, mail)) reply(edit.entry).edit = edit;
  }
  return items;
}
