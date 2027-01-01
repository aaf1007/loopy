import { useGT } from "gt-react";
import { useState } from "react";
import { formatHostTime, hasInaccessibleBriefContent } from "@t3tools/client-runtime/bot-jobs";
import type {
  BotBriefItem,
  BotBriefResult,
  BotSummary,
  BriefAccess,
  BriefAppsResult,
  BriefDecision,
  BriefDraft,
  BriefEntry,
  EnvironmentId,
  FixResult,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { ChevronRightIcon } from "lucide-react";
import { useBriefCoverageLabels } from "./useBriefAccess";
import { Button } from "../ui/button";
import { BriefReply, HiddenReplyNotice, type useReplyEdits } from "./BriefReply";

type Row = { rank: number; time: number } & (
  | { project: BotBriefItem }
  | { entry: BriefEntry; decision: BriefDecision; missing?: boolean }
);
function combine(projects: BotBriefResult | null, apps: BriefAppsResult | null) {
  const rows: Row[] = (projects?.items ?? []).map((project) => ({
    project,
    rank:
      project.reason === "approval" || project.reason === "question"
        ? 1
        : project.reason === "review"
          ? 5
          : 2,
    time: -Date.parse(project.updatedAt),
  }));
  if (!apps) return rows;
  for (const decision of apps.decisions) {
    const entry = apps.entries.find(
      (item) => item.source === decision.source && item.id === decision.entry,
    );
    if (!entry) continue;
    const urgent =
      entry.due && Date.parse(entry.due) <= Date.parse(apps.observedAt) + 24 * 60 * 60 * 1000;
    const rank = urgent
      ? 0
      : decision.kind === "overlap" || decision.related.length
        ? 2
        : decision.kind === "meeting"
          ? 4
          : 3;
    rows.push({ decision, entry, rank, time: Date.parse(entry.due ?? entry.at) });
  }
  for (const draft of apps.drafts) {
    const source = draft.source.key,
      id = draft.entry;
    if (rows.some((row) => "entry" in row && row.entry.source === source && row.entry.id === id))
      continue;
    const entry = apps.entries.find((item) => item.source === source && item.id === id) ?? {
      source,
      id,
      title: draft.title,
      at: apps.observedAt,
      excerpt: "",
      revision: draft.entryRevision,
    };
    rows.push({
      entry,
      rank: draft.review ? 1 : 6,
      time: Date.parse(entry.at),
      decision: { kind: "reply", source, entry: id, related: [] },
    });
  }
  return rows.sort((a, b) => a.rank - b.rank || a.time - b.time);
}

export function useBriefReasonLabels(): Record<BotBriefItem["reason"], string> {
  const gt = useGT();
  return {
    approval: gt("Approval needed"),
    question: gt("Question"),
    attention: gt("Needs your attention"),
    failed: gt("Run failed"),
    checks: gt("Checks failed"),
    review: gt("Review"),
    stale: gt("Refresh PR status"),
  };
}

export function BriefResults({
  inline,
  environmentId,
  bot,
  projects,
  result,
  results,
  failed,
  apps,
  access,
  zone,
  onOpenThread,
  onDraft,
  edits,
  manual,
}: {
  inline: boolean;
  edits: ReturnType<typeof useReplyEdits>;
  manual: boolean;
  environmentId: EnvironmentId;
  bot: BotSummary;
  projects: readonly { id: ProjectId; title: string }[];
  result: BotBriefResult | null;
  results: readonly FixResult[];
  failed: boolean;
  apps: BriefAppsResult | null;
  access: BriefAccess | null;
  zone: string;
  onOpenThread: (id: ThreadId) => void;
  onDraft: (entry: BriefEntry, draft: BriefDraft | null) => void;
}) {
  const gt = useGT();
  const labels = useBriefReasonLabels();
  const coverageLabels = useBriefCoverageLabels();
  // An older host never checked the zone typed for a project brief, so it may not be a real one.
  const timeZone = apps || result?.hostOffsetsMs ? zone : undefined;
  const workTimes = { timeZone, hostOffsetsMs: result?.hostOffsetsMs };
  const appTimes = { timeZone, hostOffsetsMs: apps?.hostOffsetsMs };
  const [all, setAll] = useState(false);
  if (
    apps &&
    (apps.version !== access?.version ||
      hasInaccessibleBriefContent(access, apps) ||
      (apps.googleVersion && apps.googleVersion !== access.google?.version))
  ) {
    return (
      <>
        <p role="alert" className="my-2">
          {gt("Sources changed. Refresh before using this brief.")}
        </p>
        {edits.dirty && <HiddenReplyNotice />}
      </>
    );
  }
  const rows = combine(result, apps);
  // A checked account can lose a message between refreshes. Recover only the user's edit.
  const mail = access?.sources.find(
    (source) =>
      source.kind === "mail" &&
      !source.sample &&
      apps?.coverage.some(
        (record) =>
          record.key === source.key && (record.state === "checked" || record.state === "truncated"),
      ),
  );
  const hiddenMail =
    !mail &&
    apps?.coverage.some((record) =>
      access?.sources.some(
        (item) => item.key === record.key && item.kind === "mail" && !item.sample,
      ),
    );
  const source = manual ? "manual" : apps?.googleVersion ? mail?.key : undefined;
  if (source && apps) {
    for (const id of edits.entries(source)) {
      if (rows.some((row) => "entry" in row && row.entry.id === id && row.entry.source === source))
        continue;
      const current = apps.entries.find((item) => item.source === source && item.id === id);
      rows.unshift({
        rank: 0,
        time: Date.parse(apps.observedAt),
        entry: current ?? {
          source,
          id,
          revision: 1,
          title: gt("Private reply"),
          at: apps.observedAt,
          excerpt: "",
        },
        decision: { kind: "reply", entry: id, source, related: [] },
        missing: !current && !manual,
      });
    }
  }
  const edited = new Set(rows.filter((row) => "entry" in row && edits.has(row.entry)));
  const compact = rows.filter((row, index) => index < 3 || edited.has(row));
  const partial =
    failed ||
    apps?.coverage.some((record) => record.state !== "checked") ||
    !!result?.unavailable.length;
  return (
    <>
      <div
        className={
          inline
            ? "messenger-note mb-2 flex min-h-7 flex-wrap items-center gap-x-2 pe-8"
            : "my-2 flex flex-wrap gap-x-2 text-xs text-muted-foreground"
        }
        role="status"
      >
        {result && inline && !result.working
          ? gt("Checked at {time}", {
              time: formatHostTime(workTimes, result.observedAt, { timeStyle: "short" }),
            })
          : result
            ? gt("Checked at {time} · {count} working", {
                time: formatHostTime(workTimes, result.observedAt, { timeStyle: "medium" }),
                count: result.working,
              })
            : apps &&
              gt("Checked at {time}", {
                time: formatHostTime(appTimes, apps.observedAt, { timeStyle: "medium" }),
              })}
        {timeZone && (
          <span>
            {inline && "· "}
            {timeZone}
          </span>
        )}
        {apps?.coverage.map((record) => {
          if (inline && record.state === "checked") return null;
          const src = access?.sources.find((s) => s.key === record.key);
          return (
            <span
              key={record.key}
              className={record.state === "checked" ? "" : "text-warning-foreground"}
            >
              {src?.label} · {coverageLabels[record.state]}
              {record.state !== "checked" &&
                (record.lastSuccess
                  ? gt(" · Last checked {time}", {
                      time: formatHostTime(appTimes, record.lastSuccess),
                    })
                  : gt(" · No successful read"))}
            </span>
          );
        })}
      </div>
      {hiddenMail ? (
        <p role="status" className="mb-2 text-xs text-warning-foreground">
          {gt(
            "Replies for this mailbox are hidden until access returns. Kept replies stay on this host.",
          )}
        </p>
      ) : (
        edited.size < edits.count && <HiddenReplyNotice />
      )}
      {!!result?.unavailable.length && (
        <p role="alert" className="text-warning-foreground">
          {gt("Could not check {projects}. Refresh or change sources.", {
            projects: projects
              .filter((p) => result.unavailable.includes(p.id))
              .map((p) => p.title)
              .join(", "),
          })}
        </p>
      )}
      {apps?.coverage.some((item) => item.state !== "checked") && (
        <p role="alert" className="mb-2 text-xs text-warning-foreground">
          {gt("Coverage is incomplete. Check access or change sources and refresh.")}
        </p>
      )}
      {!rows.length && !partial && (
        <p className="py-2">
          {apps
            ? gt("No new items in the selected sources.")
            : gt("Nothing needs your attention in the selected projects.")}
        </p>
      )}
      <div className="space-y-1.5" data-brief-rows={inline ? "" : undefined}>
        {(all ? rows : compact).map((row) => {
          if ("project" in row) {
            const item = row.project;
            return (
              <button
                key={item.threadId}
                type="button"
                className="flex w-full cursor-pointer items-center gap-3 rounded-xl bg-background px-3 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onOpenThread(item.threadId)}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate font-medium">{item.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {projects.find((p) => p.id === item.projectId)?.title} · {labels[item.reason]} ·{" "}
                    {formatHostTime(workTimes, item.updatedAt)}
                  </span>
                </span>
                <ChevronRightIcon className="size-4 text-muted-foreground" />
              </button>
            );
          }
          if (!apps || !access) return null;
          const { entry, decision } = row;
          const draft = apps.drafts.find(
            (item) => item.source.key === entry.source && item.entry === entry.id,
          );
          return (
            <BriefReply
              inline={inline}
              key={entry.source + ":" + entry.id}
              environmentId={environmentId}
              bot={bot}
              entry={entry}
              decision={decision}
              result={apps}
              access={access}
              missingEdit={!!row.missing}
              {...edits.forEntry(entry)}
              job={
                results.find(
                  ({ job }) =>
                    job.assignment?.source.key === entry.source &&
                    job.assignment.source.revision ===
                      access.sources.find((source) => source.key === entry.source)?.revision &&
                    job.assignment.entry === entry.id,
                )?.job
              }
              saved={draft}
              onChange={(value) => onDraft(entry, value)}
              zone={zone}
            />
          );
        })}
      </div>
      {rows.length > compact.length && (
        <Button size="xs" variant="ghost-muted" onClick={() => setAll(!all)}>
          {all ? gt("Show less") : gt("Show {count} more", { count: rows.length - compact.length })}
        </Button>
      )}
    </>
  );
}
