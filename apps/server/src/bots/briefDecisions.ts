import type { BriefDecision, BriefEntry } from "@t3tools/contracts";

const reference = (item: BriefEntry) => ({ entry: item.id, source: item.source });
const intersects = (item: BriefEntry, start: number, end: number) =>
  item.end !== undefined && Date.parse(item.at) < end && Date.parse(item.end) > start;

export function decisionsForDay({
  mail,
  calendar,
  complete,
  now,
  start,
  end,
}: {
  mail: readonly BriefEntry[];
  calendar: readonly BriefEntry[];
  complete: boolean;
  now: number;
  start: number;
  end: number;
}) {
  const decisions: BriefDecision[] = [];
  const busy = calendar.filter((event) => !event.free);
  for (const item of mail) {
    const request = item.meeting;
    if (!request) {
      decisions.push({ ...reference(item), kind: "reply", related: [] });
      continue;
    }
    const from = Date.parse(request.start);
    const until = Date.parse(request.end);
    const alternative = Date.parse(request.alternative);
    const conflicts = busy.filter((event) => intersects(event, from, until));
    const canSuggest =
      complete &&
      conflicts.length > 0 &&
      from >= start &&
      until <= end &&
      until > from &&
      alternative >= Math.max(now, until) &&
      alternative + (until - from) <= end &&
      !busy.some((event) => intersects(event, alternative, alternative + until - from));
    decisions.push({
      ...reference(item),
      kind: "request",
      related: conflicts.map(reference),
      ...(canSuggest ? { suggested: request.alternative } : {}),
    });
  }
  for (const [index, event] of calendar.entries()) {
    if (!event.end || Date.parse(event.end) <= now) continue;
    const conflicts = event.free
      ? []
      : calendar
          .slice(index + 1)
          .filter(
            (other) =>
              !other.free && intersects(other, Date.parse(event.at), Date.parse(event.end!)),
          );
    if (conflicts.length)
      decisions.push({ ...reference(event), kind: "overlap", related: conflicts.map(reference) });
    else if (
      !decisions.some((decision) =>
        decision.related.some((item) => item.entry === event.id && item.source === event.source),
      )
    ) {
      decisions.push({ ...reference(event), kind: "meeting", related: [] });
    }
  }
  return decisions;
}
