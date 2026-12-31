import { commandsByRun, summarizeChecks } from "@t3tools/client-runtime/work-log/test-commands";
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import type { EnvironmentId, OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, CircleCheckBigIcon, FlaskConicalIcon } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { useFetchedTurnItem } from "../chat/V2ItemInspector";
import { ChatChecks } from "./ChatChecks";
import { RememberCheck, type CheckDestination } from "./RememberCheck";
import { TestSummary } from "./ChatResult";

function caseNames(output: string | undefined, count: number) {
  if (!output || output.length > 128_000 || count > 100) return [];
  const names: string[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.replace(/\u001b\[[\d;]*m/g, "").trim();
    const match =
      line.match(/^[✔✓] (.{1,300}?) \(?[\d.]+\s?m?s\)?$/u) ??
      line.match(/^ok \d+ - (.{1,300})$/) ??
      line.match(/^(.{1,300}::\S+) +PASSED(?: +\[\s*\d+%\])?$/);
    if (match && match[1]) names.push(match[1]);
  }
  return names.length === count && new Set(names).size === count ? names : [];
}

function PassedCases({
  row,
  count,
  environmentId,
}: {
  row: OrchestrationV2ProjectedTurnItem;
  count: number;
  environmentId: EnvironmentId;
}) {
  const { item } = useFetchedTurnItem(row, environmentId, undefined);
  if (
    item.type !== "command_execution" ||
    item.id !== row.sourceItemId ||
    item.runId !== row.item.runId ||
    item.threadId !== row.sourceThreadId
  )
    return null;
  const names = caseNames(item.output, count);
  if (!names.length) return null;
  return (
    <ul>
      {names.map((name) => (
        <li key={name} className="flex items-center gap-2 px-0.75 py-1.5 wrap-anywhere">
          <CheckIcon size={15} className="text-(--chat-green)" />
          <bdi>{name}</bdi>
        </li>
      ))}
    </ul>
  );
}

export function WorkspaceTests({
  completed,
  destination,
  ...props
}: ComponentProps<typeof ChatChecks> & { completed: boolean; destination?: CheckDestination }) {
  const gt = useGT();
  const [details, setDetails] = useState(false);
  const { items, threadId, runId, environmentId } = props;
  const review = runId && commandsByRun(items, threadId, runId).get(runId);
  const last = review?.commands.findLast(({ test }) => test)?.row;
  const summary = completed && review && summarizeChecks(review);
  if (!last || !summary)
    return (
      <>
        <div className="mx-auto my-9 flex max-w-60 flex-col items-center gap-2 text-center text-(--chat-sub)">
          <FlaskConicalIcon size={23} />
          <strong className="text-sm text-(--chat-ink)">{gt("No completed check yet")}</strong>
          <p>{gt("Test results will appear here when this chat runs a check.")}</p>
        </div>
        {review?.commands.length ? <ChatChecks {...props} /> : null}
      </>
    );
  if (summary.status !== "passed")
    return (
      <>
        <TestSummary checks={summary} />
        <ChatChecks {...props} />
      </>
    );
  return (
    <>
      <button
        type="button"
        aria-expanded={details}
        onClick={() => setDetails(!details)}
        className="cursor-pointer rounded-xl bg-(--chat-green)/8 px-3.25 py-3 text-start hover:bg-(--chat-green)/12"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-(--chat-green)">
          <CircleCheckBigIcon size={18} />
          {gt("{count, plural, one {# test passed} other {# tests passed}}", {
            count: summary.count,
          })}
        </span>
        <bdi className="mt-1.25 block truncate text-xs text-(--chat-sub)">
          {commandDisplayText(last.item.input)}
        </bdi>
      </button>
      {details && <ChatChecks {...props} />}
      <PassedCases row={last} count={summary.count} environmentId={environmentId} />
      {destination && (
        <RememberCheck destination={destination} command={commandDisplayText(last.item.input)} />
      )}
    </>
  );
}
