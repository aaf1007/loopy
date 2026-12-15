import {
  FileDiff,
  Check,
  ChevronRight,
  CircleAlert,
  CircleDot,
  Terminal,
  Wrench,
} from "lucide-react";
import { createContext, useContext, memo, useState } from "react";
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
  const compare = useContext(OpenDiff);
  return (
    <div className="tool-detail">
      {item.itemType === "command_execution" ? (
        <CodeBlock code={item.title} language="bash" />
      ) : item.itemType !== "checkpoint" ? (
        <div>{item.title}</div>
      ) : null}
      {(item.itemType !== "checkpoint" || item.detail || failed(item)) && (
        <div className={failed(item) ? "failed" : undefined}>
          {item.status}
          {item.detail && item.detail !== item.title ? " · " + item.detail : null}
        </div>
      )}
      {Array.from(new Set(item.changedFiles)).map((path) => (
        <div key={path}>
          {item.itemType === "checkpoint" ? (
            item.checkpoint ? (
              <button
                className="file-link"
                aria-label={"Review changes to " + path}
                onClick={() => compare(item.id, path)}
              >
                <FileDiff size={13} />
                {path}
              </button>
            ) : (
              path
            )
          ) : (
            <FileLink href={path}>{path}</FileLink>
          )}
        </div>
      ))}
      {item.outputPreview && <pre>{item.outputPreview}</pre>}
      {item.isOutputOmitted && <div>Full output available in Loopy</div>}
    </div>
  );
});

export function Activity({ items }: { items: readonly ReadOnlyToolSummaryItem[] }) {
  const [expanded, setExpanded] = useState(false);
  const first = items[0];
  if (!first) return null;
  const command = first.itemType === "command_execution";
  const active = items.some((item) => item.isActive);
  const problem = items.find(failed);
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
    ? `${active ? "Running" : "Ran"} ${items.length} command${items.length === 1 ? "" : "s"}`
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
      {problem && <b>{problem.status}</b>}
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
