import { checkpointResults } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { TurnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import type { summarizeChecks } from "@t3tools/client-runtime/work-log/test-commands";
import type { RunId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { ChevronRightIcon, CircleCheckIcon, CircleXIcon, FileDiffIcon } from "lucide-react";
import type { ChatMessage } from "../../types";

export type ChatResultInfo = {
  title: string;
  totals: TurnChanges["totals"];
  checks: ReturnType<typeof summarizeChecks>;
  open: () => void;
};

export function chatResults({
  title,
  open,
  ...source
}: Parameters<typeof checkpointResults>[0] & {
  title: string;
  open: (id: RunId) => void;
}) {
  const lookup = checkpointResults(source);
  if (!lookup) return;
  return (message: Pick<ChatMessage, "id" | "runId" | "streaming">) => {
    const result = lookup(message);
    if (!result) return;
    const { totals, checks, runId } = result;
    return { title, totals, checks, open: () => open(runId) };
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
