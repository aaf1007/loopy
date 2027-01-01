import type { TeamJob } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { echo, scout, teamJob } from "../../../test/teamJob";
import { TeamReceipt } from "./TeamReceipt";

it("keeps each stop and side chat scoped to a member and collapses a completed review", async () => {
  const stop = vi.fn(),
    chat = vi.fn(),
    retry = vi.fn();
  const card = (job: TeamJob) => (
    <TeamReceipt
      members={undefined}
      job={job}
      selected={null}
      stop={stop}
      chat={chat}
      pending={false}
      retry={retry}
    />
  );
  await using screen = await render(card(teamJob));
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  await expect.element(screen.getByText("Ask Scout and Echo to work on this.")).toBeVisible();
  await button(/Open side chat · Echo/).click();
  expect(chat).toHaveBeenCalledWith(echo.id);
  await button(/Stop · Scout/).click();
  await button("Stop all").click();
  expect(stop.mock.calls).toEqual([[scout.id], []]);
  await button("What’s shared?").click();
  await expect.element(screen.getByText(/Snoodle · aaaaaaaaa · invite.ts/)).toBeVisible();
  await screen.rerender(card({ ...teamJob, phase: "reviewing" }));
  await button("Stop check").click();
  expect(stop).toHaveBeenCalledTimes(3);
  const completed: TeamJob = {
    ...teamJob,
    phase: "completed",
    review: "Both checked.",
    steps: teamJob.steps.map((step) => ({
      ...step,
      phase: "completed",
      result: "Reply " + step.memberId,
    })),
  };
  await screen.rerender(card(completed));
  await expect.element(screen.getByText("Both checked.")).toBeVisible();
  await expect.element(screen.getByText("Reply " + scout.id)).not.toBeInTheDocument();
  await button(/2 teammates finished/).click();
  await expect.element(screen.getByText("Reply " + scout.id)).toBeVisible();
  await screen.rerender(
    card({
      ...teamJob,
      phase: "stopped",
      steps: teamJob.steps.map((step) => ({ ...step, phase: "stopped" })),
    }),
  );
  await button(/Resume Draft a reply/).click();
  expect(retry).toHaveBeenCalledWith(echo.id);
});

it("keeps research in the conversation, with exact sources, a single Stop and no side chat", async () => {
  const { lead } = teamJob.request;
  const request = {
    ...teamJob.request,
    projectId: null,
    briefs: [{ member: lead, text: "Which date?" }],
    research: [
      { title: "Plan", text: "Ship in June" },
      { title: "Correction", text: "Ship in July" },
    ],
  };
  const stop = vi.fn();
  const card = (phase: TeamJob["phase"], result: string | null) => (
    <TeamReceipt
      job={{
        ...teamJob,
        request,
        phase,
        plan: { ...teamJob.plan, members: [] },
        steps: [{ phase: result ? "completed" : "running", result, memberId: lead.id }],
      }}
      selected={null}
      members={undefined}
      stop={stop}
      pending={false}
      chat={vi.fn()}
      retry={vi.fn()}
    />
  );
  await using screen = await render(card("running", null));
  await expect.element(screen.getByText("Which date?")).toBeVisible();
  await screen.getByRole("button", { name: "Stop", exact: true }).click();
  expect(stop.mock.calls).toEqual([[]]);
  await screen.rerender(card("partial", "July [2]."));
  await expect.element(screen.getByText("July [2].")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  await expect.element(screen.getByText(/Side chat/)).not.toBeInTheDocument();
  await expect.element(screen.getByText("Ship in June")).not.toBeVisible();
  await screen.getByText("1 of 2 sources cited").click();
  await expect.element(screen.getByText("Ship in June")).toBeVisible();
  await expect.element(screen.getByText("Not cited")).toBeVisible();
  await expect.element(screen.getByText("Ship in July")).toBeVisible();
  await screen.rerender(card("interrupted", "old response"));
  await expect.element(screen.getByText("Interrupted")).toBeVisible();
  await expect.element(screen.getByText("old response")).not.toBeInTheDocument();
});
