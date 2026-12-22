import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type DelegatedTaskRating,
  type DelegatedWork,
  type DelegatedWorkTask,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { DelegatedWorkReport } from "./DelegatedWorkReport";

const task = (
  name: string,
  executedModel: string,
  overrides: Partial<DelegatedWorkTask> = {},
): DelegatedWorkTask => ({
  taskId: NodeId.make(name),
  parentThreadId: ThreadId.make("parent"),
  childThreadId: ThreadId.make(name),
  projectId: ProjectId.make("project"),
  role: "review",
  followUp: false,
  driver: ProviderDriverKind.make("codex"),
  requestedModel: "asked",
  executedModels: [executedModel],
  status: "completed",
  startedAt: "2026-08-01T10:00:00.000Z",
  completedAt: "2026-08-01T10:01:00.000Z",
  pullRequests: [],
  ...overrides,
});

const fake = vi.hoisted(() => ({
  scopes: [] as string[],
  work: undefined as unknown,
  rated: [] as unknown[],
}));

vi.mock(import("~/state/presentation"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const environment = (label: string, delegatedWork: boolean) => ({
    entry: { target: { label } },
    connection: { phase: "connected" },
    serverConfig: { environment: { capabilities: { delegatedWork } } },
  });
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      presentationsAtom: Atom.make(
        new Map([
          ["local", environment("Workstation", true)],
          ["old", environment("Old server", false)],
        ]),
      ) as never,
    },
  };
});
vi.mock(import("~/state/session"), async (original) => {
  const actual = await original();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const session = Atom.make(
    AsyncResult.success({ authenticated: true, scopes: [AuthOrchestrationReadScope] }),
  );
  return {
    ...actual,
    environmentSession: { ...actual.environmentSession, sessionStateAtom: () => session } as never,
    useEnvironmentScope: (_environmentId, scope) => fake.scopes.includes(scope),
  };
});
vi.mock(import("~/state/orchestration"), async (original) => {
  const actual = await original();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const work = Atom.family((_input: string) => Atom.make(() => AsyncResult.success(fake.work)));
  const titles = Atom.make(
    AsyncResult.success({ parent: "Ship the release", fast: "Read it", stopped: "Stop it" }),
  );
  return {
    ...actual,
    orchestrationEnvironment: {
      ...actual.orchestrationEnvironment,
      delegatedWork: (target: unknown) => work(JSON.stringify(target)),
      threadTitles: () => titles,
    } as never,
  };
});
vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: (() =>
    (call: { input: { taskId: string; rating: DelegatedTaskRating | null } }) => {
      fake.rated.push(call);
      const work = fake.work as DelegatedWork;
      fake.work = {
        ...work,
        tasks: work.tasks.map((entry) => {
          if (entry.taskId !== call.input.taskId) return entry;
          const { feedback: _feedback, ...rest } = entry;
          return call.input.rating === null
            ? rest
            : { ...rest, feedback: { rating: call.input.rating, ratedAt: "2026-08-02T00:00:00Z" } };
        }),
      };
      return Promise.resolve(AsyncResult.success(undefined));
    }) as never,
}));

const report = (since: string) => (
  <AppAtomRegistryProvider>
    <DelegatedWorkReport
      selectedEnvironmentIds={null}
      hiddenProviders={new Set()}
      input={{ since, until: "2026-08-02T00:00:00.000Z" }}
    />
  </AppAtomRegistryProvider>
);

it("opens a model's tasks at their threads and counts a rating as it is given, changed and removed", async () => {
  fake.scopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
  fake.rated = [];
  fake.work = {
    truncated: false,
    tasks: [
      task("fast", "fast-model"),
      task("stopped", "slow-model", { status: "cancelled" }),
      task("gone", "slow-model", { childThreadId: null }),
    ],
  } satisfies DelegatedWork;
  await using screen = await render(report("2026-08-01T00:00:00.000Z"), { router: "/usage" });
  await expect.element(screen.getByText(/Old server: update its server/)).toBeVisible();
  await expect.element(screen.getByText("1 completed · 1 cancelled")).toBeVisible();

  await screen.getByRole("button", { name: /fast-model/ }).click();
  await expect
    .element(screen.getByRole("link", { name: "Read it" }))
    .toHaveAttribute("href", "/local/fast");
  await expect
    .element(screen.getByRole("link", { name: "From Ship the release" }))
    .toHaveAttribute("href", "/local/parent");

  await screen.getByRole("button", { name: "Accepted" }).click();
  await expect.element(screen.getByText("1 accepted")).toBeVisible();
  await screen.getByRole("button", { name: "Rejected" }).click();
  await expect.element(screen.getByText("1 rejected")).toBeVisible();
  await expect.element(screen.getByText("1 accepted")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Remove rating" }).click();
  await expect.element(screen.getByText("1 not rated")).toBeVisible();
  expect(fake.rated).toMatchObject(
    ["accepted", "rejected", null].map((rating) => ({
      environmentId: "local",
      input: { parentThreadId: "parent", taskId: "fast", rating },
    })),
  );

  await screen.getByRole("button", { name: /slow-model/ }).click();
  await expect.element(screen.getByText("Thread no longer available")).toBeVisible();
});

it("shows a rating but offers no change on a read-only connection", async () => {
  const previous = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(375, 780);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(previous.width, previous.height),
  };
  fake.scopes = [AuthOrchestrationReadScope];
  fake.work = {
    truncated: true,
    tasks: [
      task("fast", "very-long-model-name".repeat(5), {
        feedback: { rating: "reworked", ratedAt: "2026-08-02T00:00:00Z" },
      }),
    ],
  } satisfies DelegatedWork;
  await using screen = await render(report("2026-07-31T00:00:00.000Z"), { router: "/usage" });
  await screen.getByRole("button", { name: /very-long-model-name/ }).click();
  await expect.element(screen.getByText("Rated Reworked")).toBeVisible();
  await expect.element(screen.getByText(/only the newest 500 tasks/)).toBeVisible();
  expect(screen.getByRole("group", { name: "Your rating" }).elements()).toHaveLength(0);
  const root = screen.container.firstElementChild!;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
});
