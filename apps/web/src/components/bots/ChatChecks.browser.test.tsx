import {
  EnvironmentId,
  RunId,
  ThreadId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { assistantItem } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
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
