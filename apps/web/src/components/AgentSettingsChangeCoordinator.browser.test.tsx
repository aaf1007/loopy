import {
  type AgentSettingsChange,
  AgentSettingsChangeError,
  AgentSettingsChangeId,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";

const state = vi.hoisted(() => ({
  pending: null as unknown,
  answer: null as unknown,
}));

vi.mock(import("~/state/environments"), () => ({
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: "environment-1",
        label: "Laptop",
        serverConfig: { environment: { capabilities: { agentSettingsChanges: true } } },
      },
    ],
  })) as never,
  useEnvironmentProviders: () => new Map(),
}));
vi.mock(import("~/state/entities"), () => ({
  useProject: (() => ({ title: "Renamed later" })) as never,
  useThreadShell: (() => ({ title: "Tidy the project" })) as never,
}));
vi.mock(import("~/state/agentSettingsChanges"), () => ({
  agentSettingsChangeEnvironment: {
    pending: () => state.pending,
    undo: "undo",
    keep: "keep",
  } as never,
}));
vi.mock(import("~/state/use-atom-command"), () => ({
  useAtomCommand: ((command: string) => (target: unknown) =>
    (state.answer as (command: string, target: unknown) => unknown)(command, target)) as never,
}));

import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { AgentSettingsChangeCoordinator } from "./AgentSettingsChangeCoordinator";
import { ToastProvider } from "./ui/toast";

const change: AgentSettingsChange = {
  id: AgentSettingsChangeId.make("change-1"),
  createdAt: "2026-12-01T10:00:00.000Z",
  source: { type: "thread", threadId: ThreadId.make("thread-1") },
  target: { type: "project", projectId: ProjectId.make("project-1"), title: "Agent name" },
  fields: [
    {
      field: "title",
      before: { type: "text", text: "Original name" },
      after: { type: "text", text: "Agent name" },
    },
    {
      field: "scripts",
      before: { type: "list", items: ["Deploy"], total: 1 },
      after: { type: "list", items: ["Deploy"], total: 1 },
      hiddenChange: true,
      editedItems: ["Deploy"],
    },
  ],
};

it("keeps the notice up with what went wrong until the change is settled", async () => {
  const pending = Atom.make(AsyncResult.success<ReadonlyArray<AgentSettingsChange>>([change])).pipe(
    Atom.keepAlive,
  );
  const answer = vi.fn();
  state.pending = pending;
  state.answer = answer;
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <AgentSettingsChangeCoordinator />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );

  const notice = page.getByRole("region", { name: "Notifications" });
  await expect
    .element(notice.getByText("An agent changed settings for Renamed later"))
    .toBeVisible();
  await expect.element(notice.getByText("From “Tidy the project” on Laptop")).toBeVisible();
  await expect.element(notice.getByText("Original name")).toBeVisible();
  await expect
    .element(notice.getByText("Details not shown here changed for: Deploy"))
    .toBeVisible();

  const undo = notice.getByRole("button", { name: "Undo" });
  answer.mockResolvedValueOnce(
    AsyncResult.failure(Cause.fail(new AgentSettingsChangeError({ reason: "folder_unavailable" }))),
  );
  await userEvent.click(undo);
  await expect
    .element(notice.getByRole("alert"))
    .toHaveTextContent("The project's previous folder can't be used now.");
  await expect.element(undo).toBeEnabled();

  answer.mockImplementationOnce(async () => {
    appAtomRegistry.set(
      pending,
      AsyncResult.success([{ ...change, fields: [{ ...change.fields[0]!, changedSince: true }] }]),
    );
    return AsyncResult.success({ changedSince: 1 });
  });
  await userEvent.click(undo);
  await expect
    .element(notice.getByText("Not undone because it changed again since."))
    .toBeVisible();
  await expect.element(notice.getByRole("alert")).not.toBeInTheDocument();

  answer.mockImplementationOnce(async () => {
    appAtomRegistry.set(pending, AsyncResult.success([]));
    return AsyncResult.success(undefined);
  });
  await userEvent.click(notice.getByRole("button", { name: "Keep" }));
  await expect.element(notice.getByText("Original name")).not.toBeInTheDocument();
  const target = {
    environmentId: EnvironmentId.make("environment-1"),
    input: { changeId: change.id },
  };
  expect(answer.mock.calls).toEqual([
    ["undo", target],
    ["undo", target],
    ["keep", target],
  ]);
});

it("lets every change be answered when there are more than fit on screen", async () => {
  const numbers = [1, 2, 3, 4, 5];
  let changes: ReadonlyArray<AgentSettingsChange> = numbers.map((number) => ({
    ...change,
    id: AgentSettingsChangeId.make(`change-${number}`),
    fields: [{ ...change.fields[0]!, before: { type: "text", text: `Name ${number}` } }],
  }));
  const pending = Atom.make(AsyncResult.success(changes)).pipe(Atom.keepAlive);
  const answered: Array<string> = [];
  state.pending = pending;
  state.answer = async (
    command: string,
    { input }: { readonly input: { readonly changeId: AgentSettingsChangeId } },
  ) => {
    answered.push(`${command} ${input.changeId}`);
    changes = changes.filter(({ id }) => id !== input.changeId);
    appAtomRegistry.set(pending, AsyncResult.success(changes));
    return AsyncResult.success(undefined);
  };
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <AgentSettingsChangeCoordinator />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );

  const notices = page.getByRole("region", { name: "Notifications" }).getByRole("dialog");
  for (const number of numbers.toReversed()) {
    const notice = notices.filter({ hasText: `Name ${number}` });
    await expect.element(notice.getByText(`Name ${number}`)).toBeVisible();
    await userEvent.click(notice.getByRole("button", { name: number % 2 ? "Keep" : "Undo" }));
    await expect.element(notice).not.toBeInTheDocument();
  }
  expect(answered).toEqual([
    "keep change-5",
    "undo change-4",
    "keep change-3",
    "undo change-2",
    "keep change-1",
  ]);
});
