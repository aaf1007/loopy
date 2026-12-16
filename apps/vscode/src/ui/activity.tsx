import { t, statusLabel } from "../strings";
import {
  FileDiff,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleAlert,
  CircleDot,
  Terminal,
  Wrench,
} from "lucide-react";
import { createContext, useContext, memo, useState, useRef, useLayoutEffect } from "react";
import type { ReadOnlyTimelineItem, ReadOnlyToolSummaryItem } from "../threads/timeline";
import { CodeBlock, FileLink } from "./markdown";

export const OpenDiff = createContext<(itemId: string, path: string) => void>(() => {});

export function groupActivity(items: readonly ReadOnlyTimelineItem[]) {
  const rows: (ReadOnlyTimelineItem | ReadOnlyToolSummaryItem[])[] = [];
  for (const item of items) {
    const previous = rows.at(-1);
    if (
      item.kind === "notice" &&
      item.itemType === "run_interrupt_result" &&
      !Array.isArray(previous) &&
      previous?.kind === "notice" &&
      previous.itemType === "run_interrupt_request" &&
      previous.sourceThreadId === item.sourceThreadId &&
      previous.message === item.message
    ) {
      rows.pop();
    }
    if (item.kind === "tool-summary" && item.itemType === "command_execution") {
      if (Array.isArray(previous)) previous.push(item);
      else rows.push([item]);
    } else rows.push(item);
  }
  return rows;
}

function failed(item: ReadOnlyToolSummaryItem) {
  return item.status === "failed" || item.status === "interrupted" || item.status === "cancelled";
}

const ToolDetail = memo(function ToolDetail({ item }: { item: ReadOnlyToolSummaryItem }) {
  return (
    <div className="tool-detail">
      {item.itemType === "command_execution" ? (
        <CodeBlock code={item.title} language="bash" />
      ) : item.itemType !== "checkpoint" ? (
        <div>{item.title}</div>
      ) : null}
      {(item.itemType !== "checkpoint" || item.detail || failed(item)) && (
        <div className={failed(item) ? "failed" : undefined}>
          {statusLabel(item.status)}
          {item.detail && item.detail !== item.title ? " · " + item.detail : null}
        </div>
      )}
      {Array.from(new Set(item.changedFiles)).map((path) => (
        <div key={path}>
          {item.itemType === "checkpoint" ? path : <FileLink href={path}>{path}</FileLink>}
        </div>
      ))}
      {item.outputPreview && <pre>{item.outputPreview}</pre>}
      {item.isOutputOmitted && <div>{t("Full output available in Loopy")}</div>}
    </div>
  );
});

function Changes({
  item,
  checkpoint,
}: {
  item: ReadOnlyToolSummaryItem;
  checkpoint: NonNullable<ReadOnlyToolSummaryItem["checkpoint"]>;
}) {
  const compare = useContext(OpenDiff);
  const { files, count } = checkpoint;
  const [expanded, setExpanded] = useState(count <= 3);
  const firstFile = useRef<HTMLButtonElement>(null);
  const focusAfterExpand = useRef(false);
  useLayoutEffect(() => {
    if (expanded && focusAfterExpand.current) {
      firstFile.current?.focus();
      focusAfterExpand.current = false;
    }
  }, [expanded]);
  function review() {
    const first = files[0];
    if (first && count === 1) {
      compare(item.id, first.path);
    } else if (expanded) {
      firstFile.current?.focus();
    } else {
      focusAfterExpand.current = true;
      setExpanded(true);
    }
  }
  return (
    <div className="changes">
      <div className="changes-head">
        <button
          className="toggle-files"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronRight size={14} aria-hidden />
          {t(count === 1 ? "{0} file changed" : "{0} files changed", count)}
        </button>
        <button className="review" onClick={review}>
          <FileDiff size={13} aria-hidden />
          {t("Review changes")}
        </button>
      </div>
      {expanded &&
        files.map((file, index) => (
          <button
            className="change-file"
            key={file.path}
            ref={index === 0 ? firstFile : undefined}
            aria-label={t(
              "Review changes to {0}, {1} additions, {2} deletions",
              file.path,
              file.additions,
              file.deletions,
            )}
            onClick={() => compare(item.id, file.path)}
          >
            <FileDiff size={14} aria-hidden />
            <bdi>{file.path}</bdi>
            <span className="added">+{file.additions}</span>
            <span className="removed">−{file.deletions}</span>
            <ArrowUpRight size={14} aria-hidden />
          </button>
        ))}
      {item.detail && <div className="partial">{item.detail}</div>}
    </div>
  );
}

export function Activity({ items }: { items: readonly ReadOnlyToolSummaryItem[] }) {
  const [expanded, setExpanded] = useState(false);
  const first = items[0];
  if (!first) return null;
  const command = first.itemType === "command_execution";
  const active = items.some((item) => item.isActive);
  const problem = items.find(failed);
  if (first.checkpoint?.files.length && !active && !problem)
    return <Changes item={first} checkpoint={first.checkpoint} />;
  const Icon = problem
    ? CircleAlert
    : active
      ? CircleDot
      : command
        ? Terminal
        : first.status === "completed"
          ? Check
          : Wrench;
  const title = command
    ? t(
        active
          ? items.length === 1
            ? "Running {0} command"
            : "Running {0} commands"
          : items.length === 1
            ? "Ran {0} command"
            : "Ran {0} commands",
        items.length,
      )
    : first.title;
  const expandable =
    command ||
    first.detail ||
    first.outputPreview ||
    first.changedFiles.length > 0 ||
    first.isOutputOmitted ||
    title.length > 40;
  const label = (
    <>
      <Icon size={14} aria-hidden />
      <span>{title}</span>
      {problem && <b>{statusLabel(problem.status)}</b>}
    </>
  );
  if (!expandable) return <div className="tool">{label}</div>;
  return (
    <details className="activity" onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary className={problem ? "tool failed" : "tool"}>
        {label}
        <ChevronRight size={13} aria-hidden />
      </summary>
      {expanded && items.map((item) => <ToolDetail key={item.id} item={item} />)}
    </details>
  );
}
