import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { type TurnChanges, turnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import { commandsByRun, summarizeChecks } from "@t3tools/client-runtime/work-log/test-commands";
import type { RunId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { ChevronRightIcon, CircleCheckIcon, CircleXIcon, FileDiffIcon } from "lucide-react";
import type { ChatMessage, TurnDiffSummary } from "../../types";

export type ChatResultInfo = {
  title: string;
  totals: TurnChanges["totals"];
  checks: ReturnType<typeof summarizeChecks>;
  open: () => void;
};

export function chatResults({
  threadId,
  title,
  runs,
  items,
  summaries,
  open,
}: {
  threadId: ThreadId;
  title: string;
  runs: ReadonlyArray<Pick<ThreadStructure["runs"][number], "status" | "id" | "threadId">>;
  items: ThreadStructure["visibleTurnItems"];
  summaries: ReadonlyArray<TurnDiffSummary>;
  open: (id: RunId) => void;
}) {
  if (!summaries.length) return;
  const completed = new Set(
    runs
      .filter((run) => run.threadId === threadId && run.status === "completed")
      .map((run) => run.id),
  );
  const byRun = new Map<RunId, TurnDiffSummary>();
  for (const summary of summaries) {
    if (!summary.assistantMessageId || !completed.has(summary.runId)) continue;
    if (
      summary.status !== "ready" &&
      !(summary.status === "missing" && summary.repositories?.length && !summary.files.length)
    )
      continue;
    byRun.set(summary.runId, summary);
  }
  if (!byRun.size) return;
  const commands = commandsByRun(items, threadId);
  return (message: Pick<ChatMessage, "id" | "runId" | "streaming">) => {
    if (!message.runId || message.streaming) return;
    const summary = byRun.get(message.runId);
    if (!summary || summary.assistantMessageId !== message.id) return;
    const { totals } = turnChanges(summary);
    if (!totals.count) return;
    const review = commands.get(summary.runId);
    return {
      title,
      totals,
      checks: review ? summarizeChecks(review) : null,
      open: () => open(summary.runId),
    };
  };
}

export type ChatResults = ReturnType<typeof chatResults>;

export function TestSummary({ checks }: { checks: NonNullable<ChatResultInfo["checks"]> }) {
  const gt = useGT();
  const { status, count } = checks;
  switch (status) {
    case "passed":
      return (
        <span className="flex items-center gap-1.5 text-(--chat-green)">
          <CircleCheckIcon size={14} />
          {gt("{count} passed", { count })}
        </span>
      );
    case "failed":
      return (
        <span className="flex items-center gap-1.5 text-(--chat-red)">
          <CircleXIcon size={14} />
          {gt("{count, plural, one {{count} check failed} other {{count} checks failed}}", {
            count,
          })}
        </span>
      );
    case "successful":
      return gt("Exit {code}", { code: 0 });
    case "unverified":
      return gt("Tests unverified");
  }
}

export function ChatResult({ result, children }: { result: ChatResultInfo; children?: ReactNode }) {
  return (
    <div className="mt-1.75 w-full">
      <div className="chat-result">
        {children}
        <ChatResultButton result={result} />
      </div>
    </div>
  );
}

export function ChatResultButton({ result }: { result: ChatResultInfo }) {
  const gt = useGT();
  const { totals, checks } = result;
  return (
    <button
      type="button"
      onClick={result.open}
      className="flex w-full flex-wrap items-center gap-1.75 px-3.25 py-3 text-(--chat-sub) tabular-nums hover:bg-(--chat-hover) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="sr-only">{gt("Review changes")}</span>
      <span className="flex flex-wrap items-center gap-1.5">
        <FileDiffIcon size={15} />
        {gt("{count, plural, one {{count} file} other {{count} files}}", {
          count: totals.count,
        })}
        <span className="whitespace-nowrap">
          <span className="text-(--chat-green)">+{totals.additions}</span>{" "}
          <span className="text-(--chat-red)">−{totals.deletions}</span>
        </span>
      </span>
      <span className="grow" />
      {checks && <TestSummary checks={checks} />}
      <ChevronRightIcon size={14} className="rtl:rotate-180" />
    </button>
  );
}
