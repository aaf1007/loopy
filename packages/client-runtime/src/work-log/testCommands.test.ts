import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import type { ThreadStructureVisibleTurnItem as Entry } from "../state/models.ts";
import { commandsByRun, isTestCommand, summarizeChecks } from "./testCommands.ts";

it.each([
  "node --test captions.test.mjs",
  "python -m pytest -q",
  "CI=1 pnpm exec vitest run",
  "uv run pytest",
  "xcodebuild test -scheme Cue",
  "/bin/zsh -lc 'vp test run --exclude \"a|b\"'",
])("recognizes a test invocation in %s", (command) => expect(isTestCommand(command)).toBe(true));
it.each([
  "echo npm test",
  "npm test || true",
  "node ./unrelated.js --test",
  "node --test; echo yes",
  "pytest | tail -1",
  "bash -c 'vitest run && echo done'",
  "npm test &",
  "pytest --collect-only",
  "cargo test --no-run",
  "vitest list",
  "jest --help",
  "pytest\ntrue",
  "pytest '",
])("does not turn %s into evidence", (command) => expect(isTestCommand(command)).toBe(false));

const threadId = ThreadId.make("cue");
const runId = RunId.make("captions");
type Command = Extract<Entry["item"], { type: "command_execution" }>;
function command(position: number, fields: Partial<Command> = {}) {
  const id = TurnItemId.make("item" + position);
  return {
    position,
    sourceThreadId: threadId,
    sourceItemId: id,
    visibility: "local",
    item: {
      id,
      threadId,
      runId,
      nodeId: null,
      providerTurnId: null,
      providerThreadId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: position,
      status: "completed",
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: DateTime.makeUnsafe("2026-10-01T00:00Z"),
      type: "command_execution",
      input: "node --test",
      exitCode: 0,
      reportedPassingTests: 8,
      ...fields,
    },
  } satisfies Entry;
}

const summary = (...rows: Entry[]) => summarizeChecks(commandsByRun(rows, threadId).get(runId)!);
it("counts only the latest attempt of each local invocation and keeps earlier output available", () => {
  const rows: Entry[] = [
    command(0, { exitCode: 1 }),
    command(1),
    { ...command(2), visibility: "inherited" },
    { ...command(3), sourceThreadId: ThreadId.make("elsewhere") },
    command(4, { threadId: ThreadId.make("other") }),
    command(5, { runId: RunId.make("other") }),
  ];
  expect(commandsByRun(rows, threadId, runId).get(runId)?.commands).toHaveLength(2);
  expect(summary(...rows)).toEqual({ status: "passed", count: 8 });
  expect(summary(...rows, command(6, { input: "pytest" }))).toEqual({
    status: "successful",
    count: 2,
  });
  expect(summary(...rows, command(7, { exitCode: 1 }))).toEqual({ status: "failed", count: 1 });
});

it("does not claim a success after an edit, a missing exit, an interruption or truncated history", () => {
  const edit = command(2);
  expect(
    summary(command(1), {
      ...edit,
      item: { ...edit.item, type: "file_change", fileName: "captions.mjs" },
    })?.status,
  ).toBe("unverified");
  expect(summary(command(1, { outputIndicatesFailure: true }))?.status).toBe("failed");
  expect(summary(command(1, { exitCode: undefined }))?.status).toBe("unverified");
  expect(summary(command(1, { status: "interrupted" }))?.status).toBe("unverified");
  expect(
    summary(command(1, { deferredWork: { cursor: "next", itemCount: 3, lastOrdinal: 9 } }))?.status,
  ).toBe("unverified");
  expect(summary(command(1, { reportedPassingTests: undefined }))).toEqual({
    status: "successful",
    count: 1,
  });
  expect(summary(command(1, { input: "echo 8 tests passed" }))).toBeNull();
});

it("keeps nested runs and monitors out of project verification", () => {
  for (const fields of [{ monitor: true }, { parentItemId: TurnItemId.make("worker") }]) {
    const other = command(2, fields);
    expect(summary(other)).toBeNull();
    expect(summary(command(1, { exitCode: 1 }), other)).toEqual({ status: "failed", count: 1 });
  }
});

it("requires a new check after any unreviewed command or unfinished edit", () => {
  const edit = command(2);
  for (const later of [
    command(2, { input: "git apply patch.diff" }),
    {
      ...edit,
      item: { ...edit.item, type: "file_change", fileName: "captions.ts", status: "running" },
    },
  ] satisfies Entry[]) {
    expect(summary(command(1), later)?.status).toBe("unverified");
    expect(summary(command(1), later, command(3))?.status).toBe("passed");
  }
});
