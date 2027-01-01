import type { ThreadId, RunId } from "@t3tools/contracts";
import type { ThreadStructureVisibleTurnItem as Entry } from "../state/models.ts";
import { singleCommandArguments } from "./commandLabel.ts";

export function isTestCommand(command: string) {
  if (command.length > 4096) return false;
  const args = singleCommandArguments(command);
  if (
    !args ||
    args.some((arg) =>
      /^(?:-h|--(?:version|help|dry-run|no-run|collect-only|listTests|list|fixtures))$/.test(arg),
    )
  )
    return false;
  while (/^[a-z_]\w*=/i.test(args[0] ?? "")) args.shift();
  if (/^(uv run|pnpm exec|python3? -m)$/.test(args.slice(0, 2).join(" "))) args.splice(0, 2);
  if (args[0] === "npx" || args[0] === "bunx") args.shift();
  const program = args.shift()?.split(/[/\\]/).at(-1) ?? "";
  if (/^(vitest|jest|pytest|mocha|rspec|phpunit|ctest|unittest)$/.test(program))
    return args[0] !== "list";
  if (program === "node") return args[0] === "--test";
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

type Command = Extract<Entry["item"], { type: "command_execution" }>;
type Review = {
  commands: Array<{ row: Omit<Entry, "item"> & { item: Command }; test: boolean }>;
  lastChange: number;
  partial: boolean;
};

export function commandsByRun(items: ReadonlyArray<Entry>, threadId: ThreadId, only?: RunId) {
  const reviews = new Map<RunId, Review>();
  for (const row of items) {
    const { item } = row;
    if (
      row.sourceThreadId !== threadId ||
      row.visibility !== "local" ||
      item.threadId !== threadId ||
      !item.runId ||
      (only && item.runId !== only)
    )
      continue;
    if (item.type !== "file_change" && item.type !== "command_execution" && !item.deferredWork)
      continue;
    let review = reviews.get(item.runId);
    if (!review) {
      review = { commands: [], lastChange: -1, partial: false };
      reviews.set(item.runId, review);
    }
    if (item.deferredWork) review.partial = true;
    if (item.type === "file_change") review.lastChange = Math.max(review.lastChange, row.position);
    if (item.type !== "command_execution") continue;
    const test = item.parentItemId === null && !item.monitor && isTestCommand(item.input);
    // A command can change the checkout without a separate file_change item.
    if (!test) review.lastChange = Math.max(review.lastChange, row.position);
    review.commands.push({ row: { ...row, item }, test });
  }
  return reviews;
}

export function summarizeChecks(review: Review) {
  const latest = new Map<string, Review["commands"][number]["row"]>();
  for (const { row, test } of review.commands) if (test) latest.set(row.item.input, row);
  if (!latest.size) return null;
  let failed = 0;
  let incomplete = review.partial;
  let cases: number | undefined;
  for (const { item, position } of latest.values()) {
    if (
      item.status === "failed" ||
      item.outputIndicatesFailure ||
      (item.exitCode !== undefined && item.exitCode !== 0)
    )
      failed++;
    if (item.status !== "completed" || item.exitCode !== 0 || position < review.lastChange)
      incomplete = true;
    if (latest.size === 1) cases = item.reportedPassingTests;
  }
  if (failed) return { status: "failed" as const, count: failed };
  if (incomplete) return { status: "unverified" as const, count: latest.size };
  return cases
    ? { status: "passed" as const, count: cases }
    : { status: "successful" as const, count: latest.size };
}
