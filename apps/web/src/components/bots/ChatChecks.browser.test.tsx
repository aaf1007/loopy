import {
  CheckpointRef,
  MessageId,
  EnvironmentId,
  RunId,
  ThreadId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { assistantItem } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { ChatResult, chatResults } from "./ChatResult";
import { WorkspaceTests } from "./WorkspaceTests";
import { ChatChecks } from "./ChatChecks";

const threadId = ThreadId.make("cue");
const runId = RunId.make("captions");
const environmentId = EnvironmentId.make("laptop");

function command(input: string, exitCode?: number): OrchestrationV2ProjectedTurnItem {
  const source = assistantItem(threadId, runId, input, 1, "");
  return {
    position: 1,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: source.id,
    item: {
      ...source,
      type: "command_execution",
      input,
      output: "Recorded output for " + input,
      ...(exitCode !== undefined && { exitCode }),
    },
  };
}

it("shows commands and exit codes only for the selected turn in the current agent chat", async () => {
  const sibling = command("go test ./sibling", 0);
  const prior = command("pytest stale", 0);
  const boast = command("npm test", 0);
  const items: OrchestrationV2ProjectedTurnItem[] = [
    { ...boast, item: assistantItem(threadId, runId, "reply", 1, "All tests passed") },
    { ...sibling, sourceThreadId: ThreadId.make("sibling") },
    { ...prior, item: { ...prior.item, runId: RunId.make("before") } },
    { ...command("vp test inherited", 0), visibility: "inherited" },
    command("echo npm test", 0),
    command("python -m pytest"),
    command("vp test run captions", 1),
  ];
  await using _screen = await render(
    <ChatChecks {...{ items, environmentId, threadId, runId }} selected />,
  );
  await page.getByRole("button", { name: /Tests.*2.*Selected turn/ }).click();
  await expect.element(page.getByText("Exit 1")).toBeVisible();
  await expect.element(page.getByText("Exit code unavailable")).toBeVisible();
  await expect.element(page.getByText("Exit 0")).not.toBeInTheDocument();
  await expect.element(page.getByText(/Recorded output/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: /vp test run captions/ }).click();
  await expect.element(page.getByText("Recorded output for vp test run captions")).toBeVisible();
  await page.getByRole("button", { name: "Show all commands" }).click();
  await expect.element(page.getByText("echo npm test")).toBeVisible();
  await expect
    .element(page.getByText(/sibling|inherited|stale|All tests passed/))
    .not.toBeInTheDocument();
});

it("leaves the list empty until a local command is recorded", async () => {
  await using _screen = await render(
    <ChatChecks
      environmentId={environmentId}
      threadId={threadId}
      runId={null}
      selected={false}
      items={[command("go test ./...", 0)]}
    />,
  );
  await page.getByRole("button", { name: /Tests.*0.*Latest turn/ }).click();
  await expect.element(page.getByText("No test command found in this turn.")).toBeVisible();
});

it("opens the final response’s own checkpoint with its full totals and verified test count", async () => {
  const id = MessageId.make("answer");
  const message = { id, runId, streaming: false };
  const summary = {
    runId,
    checkpointTurnCount: 1,
    checkpointRef: CheckpointRef.make("captions"),
    status: "ready" as const,
    assistantMessageId: id,
    files: [{ path: "captions.ts", kind: "modified", additions: 3, deletions: 1 }],
    filesTotal: { count: 2, additions: 7, deletions: 1 },
    completedAt: "2026-07-25T11:00:00Z",
  };
  const passed = command("node --test", 0);
  if (passed.item.type !== "command_execution") throw new Error("Expected a command");
  const opened: RunId[] = [];
  const run = { id: runId, threadId, status: "completed" as const };
  const context = {
    title: "Cue · Captions",
    threadId,
    runs: [run, { ...run, id: RunId.make("later") }],
    summaries: [summary],
    items: [{ ...passed, item: { ...passed.item, reportedPassingTests: 8 } }],
    open: (id: RunId) => opened.push(id),
  };
  const results = chatResults(context);
  expect(results?.({ ...message, id: MessageId.make("progress") })).toBeUndefined();
  expect(results?.({ ...message, streaming: true })).toBeUndefined();
  expect(
    chatResults({ ...context, runs: [{ ...run, status: "failed" }] })?.(message),
  ).toBeUndefined();
  expect(
    chatResults({ ...context, threadId: ThreadId.make("sibling") })?.(message),
  ).toBeUndefined();
  expect(
    chatResults({ ...context, summaries: [{ ...summary, status: "stale" }] })?.(message),
  ).toBeUndefined();
  for (const fields of [{ monitor: true }, { parentItemId: passed.item.id }]) {
    const nested = chatResults({
      ...context,
      items: [{ ...passed, item: { ...passed.item, ...fields, reportedPassingTests: 8 } }],
    });
    expect(nested?.(message)?.checks).toBeNull();
  }
  const result = results?.(message);
  if (!result) throw new Error("Missing checkpoint");
  await using _screen = await render(<ChatResult result={result} />);
  await page.getByRole("button", { name: /Review changes.*2 files.*\+7.*−1.*8 passed/ }).click();
  expect(opened).toEqual([runId]);
});

it("only lists test names that match the last complete result and still exposes earlier attempts", async () => {
  const previous = command("node --test", 1);
  const passed = command("node --test", 0);
  if (passed.item.type !== "command_execution") throw new Error("Expected a command");
  const name = "renders the subtitle";
  const output = `✔ ${name} (1.24ms)\n✔ skips notes (1.2ms)\nℹ tests 2\nℹ pass 2`;
  const props = { environmentId, threadId, runId, selected: true, completed: true };
  const item = { ...passed.item, reportedPassingTests: 2, output };
  const first = assistantItem(threadId, runId, "fail", 1, "");
  const failed = { ...previous, sourceItemId: first.id, item: { ...previous.item, id: first.id } };
  await using screen = await render(
    <WorkspaceTests {...props} items={[failed, { ...passed, item }]} />,
  );
  await expect.element(page.getByText(name)).toBeVisible();
  await expect.element(page.getByText("skips notes")).toBeVisible();
  await page.getByRole("button", { name: /2 tests passed/ }).click();
  await page.getByRole("button", { name: /Tests.*Selected turn/ }).click();
  await expect.element(page.getByText("Exit 1")).toBeVisible();
  await expect.element(page.getByText("Exit 0")).toBeVisible();
  await screen.rerender(
    <WorkspaceTests
      {...props}
      items={[{ ...passed, item: { ...item, output: "ok 1 - incomplete" } }]}
    />,
  );
  await expect.element(page.getByRole("listitem")).not.toBeInTheDocument();
  await screen.rerender(
    <WorkspaceTests {...props} items={[{ ...passed, item }]} completed={false} />,
  );
  await expect.element(page.getByText("No completed check yet")).toBeVisible();
  await expect.element(page.getByText("2 tests passed")).not.toBeInTheDocument();
});
