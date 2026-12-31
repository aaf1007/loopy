import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { commandsByRun } from "@t3tools/client-runtime/work-log/test-commands";
import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, FlaskConicalIcon } from "lucide-react";
import { useState } from "react";
import { FetchedToolOutput } from "../chat/V2ItemInspector";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Button } from "../ui/button";

type Command = Extract<OrchestrationV2ProjectedTurnItem["item"], { type: "command_execution" }>;

function CommandResult({ item }: { item: Command }) {
  const gt = useGT();
  if (item.status === "interrupted" || item.status === "cancelled") return gt("Stopped");
  if (item.status !== "completed" && item.status !== "failed")
    return item.status === "running" ? gt("Running") : gt("No result yet");
  const failed = item.status === "failed" || item.outputIndicatesFailure;
  if (item.exitCode === undefined) return failed ? gt("Failed") : gt("Exit code unavailable");
  const code = gt("Exit {code}", { code: item.exitCode });
  return failed && item.exitCode === 0 ? gt("Failed") : code;
}

export function ChatChecks({
  environmentId,
  threadId,
  runId,
  items,
  selected,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  runId: RunId | null;
  items: ThreadStructure["visibleTurnItems"];
  selected: boolean;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const commands = runId ? (commandsByRun(items, threadId, runId).get(runId)?.commands ?? []) : [];
  const tests = commands.filter((command) => command.test);
  const displayed = all ? commands : tests;
  return (
    <div className="shrink-0 border-b border-border/60 bg-muted/15">
      <Collapsible>
        <CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-2 text-start text-xs hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <FlaskConicalIcon className="size-3.5 text-muted-foreground" />
          <span className="font-medium">{gt("Tests")}</span>
          <span className="text-muted-foreground">
            {tests.length} · {selected ? gt("Selected turn") : gt("Latest turn")}
          </span>
          <ChevronDownIcon className="ms-auto size-3.5 text-muted-foreground group-data-open:rotate-180" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="max-h-[32dvh] space-y-1 overflow-auto px-4 pb-3 text-xs">
            {!displayed.length && (
              <p className="text-pretty text-muted-foreground">
                {gt("No test command found in this turn.")}
              </p>
            )}
            {displayed.map(({ row }) => (
              <Collapsible key={row.sourceItemId}>
                <CollapsibleTrigger className="flex w-full items-baseline gap-2 py-1.5 text-start focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <code className="min-w-0 flex-1 break-all">
                    {commandDisplayText(row.item.input)}
                  </code>
                  <span className="max-w-1/2 shrink-0 text-muted-foreground">
                    <CommandResult item={row.item} />
                  </span>
                </CollapsibleTrigger>
                <CollapsiblePanel>
                  <FetchedToolOutput environmentId={environmentId} projectedItem={row} />
                </CollapsiblePanel>
              </Collapsible>
            ))}
            {commands.length !== tests.length && (
              <Button size="xs" variant="ghost-muted" onClick={() => setAll(!all)}>
                {all ? gt("Tests") : gt("Show all commands")}
              </Button>
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
