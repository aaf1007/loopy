import { ThreadId, TurnItemId } from "@t3tools/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import type { ReadOnlyToolSummaryItem } from "../threads/timeline";
import { Activity, groupActivity } from "./activity";

it("collapses adjacent commands without hiding failures or grouping across other activity", () => {
  const command: ReadOnlyToolSummaryItem = {
    id: "first",
    itemId: TurnItemId.make("one"),
    sourceThreadId: ThreadId.make("thread"),
    position: 0,
    ordinal: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    kind: "tool-summary",
    itemType: "command_execution",
    title: "long command\n".repeat(100),
    status: "completed",
    isActive: false,
    detail: "Exit code 0",
    changedFiles: [],
    outputPreview: "stdout",
    isOutputOmitted: false,
  };
  const error = { ...command, id: "second", status: "failed" as const, detail: "Exit code 1" };
  const checkpoint = { ...command, id: "checkpoint", itemType: "checkpoint" as const };
  const last = { ...command, id: "last" };
  const rows = groupActivity([command, error, checkpoint, last]);
  expect(rows).toEqual([[command, error], checkpoint, [last]]);
  const html = renderToStaticMarkup(<Activity items={[command, error]} />);
  expect(html).toContain("Ran 2 commands");
  expect(html).toContain("failed");
  expect(html).not.toContain("long command");
  expect(html).not.toContain("stdout");
});

it("shows a matching stop request and result once, keeping different outcomes", () => {
  const request = {
    id: "stop",
    itemId: TurnItemId.make("stop"),
    sourceThreadId: ThreadId.make("thread"),
    position: 0,
    ordinal: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    kind: "notice",
    itemType: "run_interrupt_request",
    tone: "warning",
    message: "Stopped by user",
    detail: null,
    code: null,
  } as const;
  const result = { ...request, id: "result", itemType: "run_interrupt_result" as const };
  expect(groupActivity([request, result])).toEqual([result]);
  expect(groupActivity([request, { ...result, message: "Already stopped" }])).toHaveLength(2);
});
