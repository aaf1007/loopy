import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ThreadId,
  UsageDay,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  delegatedWorkInput,
  groupDelegatedWork,
  type DelegatedWorkItem,
} from "./delegatedWork.logic";

let tasks = 0;
const task = (overrides: Partial<DelegatedWorkItem> = {}): DelegatedWorkItem => ({
  environmentId: EnvironmentId.make("local"),
  taskId: NodeId.make(`task-${++tasks}`),
  parentThreadId: ThreadId.make("parent"),
  childThreadId: ThreadId.make("child"),
  projectId: ProjectId.make("project"),
  role: "review",
  followUp: false,
  driver: ProviderDriverKind.make("codex"),
  requestedModel: "asked",
  executedModels: ["fast"],
  status: "completed",
  startedAt: "2026-08-01T10:00:00.000Z",
  completedAt: "2026-08-01T10:01:00.000Z",
  pullRequests: [],
  ...overrides,
});
const pullRequest = (checksState?: "passing" | "failing" | "pending") => ({
  url: "https://github.com/acme/widgets/pull/1",
  number: 1,
  state: "open" as const,
  syncedAt: "2026-08-01T10:02:00.000Z",
  ...(checksState === undefined ? {} : { checksState }),
});
const usage = (tokens: number, complete = true) => ({
  inputTokens: tokens - 1,
  outputTokens: 1,
  complete,
});

describe("groupDelegatedWork", () => {
  it("compares the models that ran, across environments, without turning gaps into results", () => {
    const [review, unspecified] = groupDelegatedWork(
      [
        task({ usage: usage(100), pullRequests: [pullRequest("passing"), pullRequest("failing")] }),
        task({
          environmentId: EnvironmentId.make("remote"),
          completedAt: "2026-08-01T10:03:00.000Z",
          usage: usage(900, false),
          pullRequests: [pullRequest()],
          feedback: { rating: "reworked", ratedAt: "2026-08-02T00:00:00.000Z" },
        }),
        // Stopped after a second, with few tokens: neither may make the model look quick or cheap.
        task({
          status: "cancelled",
          completedAt: "2026-08-01T10:00:01.000Z",
          usage: usage(2),
        }),
        task({ status: "unfinished", completedAt: null }),
        task({ executedModels: ["slow"], status: "failed" }),
        task({ executedModels: [] }),
        task({ executedModels: ["slow", "fast"] }),
        task({ role: undefined }),
      ].map(({ role, ...rest }) => (role === undefined ? rest : { ...rest, role })),
      { byProject: false },
    );

    expect(unspecified).toMatchObject({ kind: "unspecified", count: 1 });
    expect(review?.count).toBe(7);
    expect(
      review?.groups.map((group) => [
        group.executedModels,
        group.requestedModel,
        group.items.length,
      ]),
    ).toEqual([
      [["fast"], null, 4],
      [["fast", "slow"], null, 1],
      [["slow"], null, 1],
      [[], "asked", 1],
    ]);
    expect(review?.groups[0]).toMatchObject({
      outcomes: { completed: 2, failed: 0, cancelled: 1, interrupted: 0, unfinished: 1 },
      checks: { passing: 0, failing: 1, pending: 0, unknown: 3 },
      ratings: { accepted: 0, reworked: 1, rejected: 0, unrated: 3 },
      elapsedMs: { median: 120_000, known: 2 },
      tokens: { median: 100, known: 1 },
    });
  });

  it("keeps projects with the same id on two environments apart", () => {
    const items = [task(), task({ environmentId: EnvironmentId.make("remote") })];
    expect(groupDelegatedWork(items, { byProject: false })[0]?.groups).toHaveLength(1);
    expect(groupDelegatedWork(items, { byProject: true })[0]?.groups).toHaveLength(2);
  });
});

it("covers whole local days, and the exact hours of the past day", () => {
  const days = {
    // Berlin moved its clocks forward on March 29.
    sinceDay: UsageDay.make("2026-03-28"),
    untilDay: UsageDay.make("2026-03-29"),
    timeZone: "Europe/Berlin",
  };
  expect(delegatedWorkInput(days)).toEqual({
    since: "2026-03-27T23:00:00.000Z",
    until: "2026-03-29T22:00:00.000Z",
  });
  const hours = { sinceTime: "2026-03-28T10:15:00.000Z", untilTime: "2026-03-29T10:15:00.000Z" };
  expect(delegatedWorkInput({ ...days, ...hours })).toEqual({
    since: hours.sinceTime,
    until: hours.untilTime,
  });
});
