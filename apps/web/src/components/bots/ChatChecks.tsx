import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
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

function isTestCommand(command: string) {
  const line = commandDisplayText(command).trim().slice(0, 4096);
  const args = line.split(/\s+/);
  while (/^[a-z_]\w*=/i.test(args[0] ?? "")) args.shift();
  if (/^(uv run|pnpm exec|python3? -m)$/.test(args.slice(0, 2).join(" "))) args.splice(0, 2);
  if (args[0] === "npx" || args[0] === "bunx") args.shift();
  const program = args.shift()?.split(/[/\\]/).at(-1) ?? "";
  if (/^(vitest|jest|pytest|mocha|rspec|phpunit|ctest|unittest)$/.test(program)) return true;
  if (program === "node") return args.includes("--test");
  if (program === "xcodebuild") return args.includes("test");
  if (
    !/^(npm|pnpm|bun|yarn|vp|go|cargo|swift|dotnet|mix|deno|flutter|make|gradle|mvn|playwright)$/.test(
      program,
    )
  )
    return false;
  const script = args[0] === "run" ? args[1] : args[0];
  return /^test(?::[\w-]+)?$/.test(script ?? "");
}

function commandsForReview(
  items: ThreadStructure["visibleTurnItems"],
  threadId: ThreadId,
  runId: RunId | null,
) {
  return items.flatMap((row) => {
    const item = row.item;
    if (
      !runId ||
      row.sourceThreadId !== threadId ||
      row.visibility !== "local" ||
      item.threadId !== threadId ||
      item.runId !== runId ||
      item.type !== "command_execution"
    )
      return [];
    return [{ row: { ...row, item }, test: isTestCommand(item.input) }];
  });
}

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
  const commands = commandsForReview(items, threadId, runId);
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
