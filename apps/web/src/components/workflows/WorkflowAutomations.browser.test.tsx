import { Atom } from "effect/reactivity";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  type StudioAutomationItem,
  type StudioAutomationList,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { WorkflowAutomations } from "./WorkflowAutomations";

const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("app");
const state = vi.hoisted(() => ({
  list: null as unknown,
  commands: [] as Array<readonly [label: string, input: unknown]>,
  permitted: true,
}));
const canOperate = Atom.make(true);
const cannotOperate = Atom.make(false);

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      studioAutomations: (() => "automations") as never,
      studioAutomationActivate: {
        ...actual.serverEnvironment.studioAutomationActivate,
        permissionAtom: () => (state.permitted ? canOperate : cannotOperate),
      },
    },
  };
});
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: state.list,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label: string }) =>
    (value: { readonly input: unknown }) => {
      state.commands.push([command.label, value.input]);
      return Promise.resolve({ _tag: "Success", value: undefined });
    }) as never,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentHttpBaseUrl: (() => "http://127.0.0.1:3773") as never,
}));

const item = (fields: Partial<StudioAutomationItem>): StudioAutomationItem => ({
  projectId,
  workflowId: "nightly",
  name: "Nightly triage",
  revision: 3,
  archived: false,
  trigger: { type: "schedule", schedule: { type: "interval", minutes: 30 } },
  state: "inactive",
  activatedRevision: null,
  model: null,
  nextRunAt: null,
  lastRunId: null,
  lastRunAt: null,
  lastError: null,
  ...fields,
});
function setup(items: ReadonlyArray<StudioAutomationItem>, enabled = true) {
  state.list = { enabled, timeZone: "UTC", items } satisfies StudioAutomationList;
  state.commands = [];
  state.permitted = true;
}

it("activates only after confirming, and turns off or reactivates a changed automation", async () => {
  setup([
    item({}),
    item({
      workflowId: "hook",
      name: "Deploy hook",
      trigger: { type: "webhook" },
      state: "changed",
      activatedRevision: 1,
      model: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
      hook: { path: "/api/hooks/studio-abc/secret", url: null },
      lastError: "A linked workflow changed. Activate this automation again.",
    }),
  ]);
  await using screen = await render(
    <>
      <ConfirmDialogHost />
      <WorkflowAutomations environmentId={environmentId} projectId={projectId} />
    </>,
  );
  await expect.element(screen.getByText("Every 30 min")).toBeVisible();
  await expect.element(screen.getByText("Paused: changed since activation")).toBeVisible();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("A linked workflow changed. Activate this automation again.");
  await expect
    .element(screen.getByRole("textbox", { name: "Webhook URL" }))
    .toHaveValue("http://127.0.0.1:3773/api/hooks/studio-abc/secret");
  await expect.element(screen.getByText(/Refused until it is active/)).toBeVisible();

  await screen.getByRole("button", { name: "Activate", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(state.commands).toEqual([]);
  await screen.getByRole("button", { name: "Activate", exact: true }).click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect
    .poll(() => state.commands)
    .toEqual([
      [
        "environment-data:studio:automation-activate",
        { projectId, workflowId: "nightly", revision: 3 },
      ],
    ]);

  await screen.getByRole("button", { name: "Turn off" }).click();
  await expect
    .poll(() => state.commands.at(-1))
    .toEqual(["environment-data:studio:automation-disable", { projectId, workflowId: "hook" }]);
});

it("shows a reader the list without controls and explains when Labs is off", async () => {
  setup([item({ state: "active", nextRunAt: "2026-12-18T10:00:00.000Z" })], false);
  state.permitted = false;
  await using screen = await render(<WorkflowAutomations environmentId={environmentId} />);
  await expect
    .element(screen.getByText("Turn on Workflows in Labs. Until then nothing here runs by itself."))
    .toBeVisible();
  await expect.element(screen.getByText("Active")).toBeVisible();
  await expect.element(screen.getByText("Next run")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn off" })).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Activate", exact: true }))
    .not.toBeInTheDocument();
});

it("offers no activation while Labs is off but still lets an operator turn one off", async () => {
  setup([item({}), item({ workflowId: "hook", name: "Deploy hook", state: "changed" })], false);
  await using screen = await render(<WorkflowAutomations environmentId={environmentId} />);
  await expect.element(screen.getByRole("button", { name: "Turn off" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Activate/ })).not.toBeInTheDocument();
});

it("offers to activate again when an active automation's last firing was refused", async () => {
  const lastError = "A linked workflow changed. Activate this automation again.";
  setup([item({ state: "active", activatedRevision: 3, lastError })]);
  await using screen = await render(
    <>
      <ConfirmDialogHost />
      <WorkflowAutomations environmentId={environmentId} projectId={projectId} />
    </>,
  );
  await expect.element(screen.getByRole("alert")).toHaveTextContent(lastError);
  await screen.getByRole("button", { name: "Activate again" }).click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect
    .poll(() => state.commands)
    .toEqual([
      [
        "environment-data:studio:automation-activate",
        { projectId, workflowId: "nightly", revision: 3 },
      ],
    ]);
});

it("tells how to add an automation when none exist", async () => {
  setup([]);
  await using screen = await render(<WorkflowAutomations environmentId={environmentId} />);
  await expect.element(screen.getByText("No automatic triggers")).toBeVisible();
});
