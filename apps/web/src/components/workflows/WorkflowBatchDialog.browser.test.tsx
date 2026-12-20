import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import type { WorkflowBatchPreviewInput } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { buildSidebarProjectSnapshots } from "~/sidebarProjectGrouping";
import { useUiStateStore } from "~/uiStateStore";
import { render } from "../../../test/render";
import { WorkflowLibrary } from "./WorkflowLibrary";

const fixture = projectProfileFixtures();
const actions = vi.hoisted(() => ({ list: vi.fn(), preview: vi.fn(), start: vi.fn() }));
const permitted = Atom.make(true);
vi.mock("~/state/server", async (original) => ({
  ...(await original<typeof import("~/state/server")>()),
  serverEnvironment: {
    studioList: actions.list,
    workflowBatchPreview: actions.preview,
    workflowBatchStart: Object.assign(actions.start, { permissionAtom: () => permitted }),
  },
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: (command: unknown) => command }));
vi.mock("~/state/session", async (original) => ({
  ...(await original<typeof import("~/state/session")>()),
  useEnvironmentsWithScope: () => new Set([fixture.local, fixture.remote]),
}));
vi.mock("~/hooks/useSidebarProjectGroups", () => ({
  useSidebarProjectGroups: () =>
    buildSidebarProjectSnapshots({
      projects: fixture.projects,
      settings: fixture.settings,
      primaryEnvironmentId: fixture.local,
      resolveEnvironmentLabel: (id) => id,
    }),
}));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<typeof import("~/state/entities")>()),
  useProjects: () => fixture.projects,
  useServerConfigs: () =>
    new Map(
      [fixture.local, fixture.remote].map((id) => [
        id,
        {
          environment: { capabilities: { workflowBatches: true } },
          settings: { workflowsEnabled: true },
        },
      ]),
    ),
}));
vi.mock("~/state/environments", async (original) => ({
  ...(await original<typeof import("~/state/environments")>()),
  useEnvironmentIdentities: () =>
    [fixture.local, fixture.remote].map((environmentId) => ({ environmentId })),
  useConnectedEnvironmentIds: () => [fixture.local, fixture.remote],
}));

function setup() {
  actions.list.mockReset().mockResolvedValue({
    _tag: "Success",
    value: [{ id: "review", name: "Review", revision: 3, archived: false, updatedAt: 1 }],
  });
  actions.preview
    .mockReset()
    .mockImplementation(async ({ input }: { input: WorkflowBatchPreviewInput }) => ({
      _tag: "Success",
      value: input.targets.map((target) =>
        target.projectId === "website"
          ? { ...target, eligible: false, reason: "Fixture unavailable" }
          : { ...target, eligible: true, fingerprint: "f".repeat(64) },
      ),
    }));
  actions.start.mockReset().mockResolvedValue({ _tag: "Success", value: ["run1"] });
  const { projectProfiles } = useUiStateStore.getState();
  useUiStateStore.setState({ projectProfiles: [fixture.work] });
  return {
    [Symbol.dispose]() {
      useUiStateStore.setState({ projectProfiles });
    },
  };
}

it("previews grouped copies from the library and submits only remaining destinations after confirmation", async () => {
  using _profiles = setup();
  const { local, app } = fixture;
  await using screen = await render(
    <WorkflowLibrary
      projects={[
        {
          environmentId: local,
          projectId: app.id,
          title: app.title,
          workspaceRoot: app.workspaceRoot,
          environmentLabel: "Laptop",
        },
      ]}
      scope={{}}
      onScopeChange={vi.fn()}
    />,
  );
  const open = async () => {
    await screen.getByRole("button", { name: "Run across a profile" }).click();
    await page.getByRole("combobox", { name: "Choose a profile" }).click();
    await page.getByRole("option", { name: "Loopy" }).click();
    await expect.element(page.getByText("Skipped · Fixture unavailable")).toBeVisible();
  };
  await open();
  await expect.element(page.getByText("Review · v3 · loopy on Laptop")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start 2 runs" })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(actions.start).not.toHaveBeenCalled();
  await open();
  await userEvent.fill(page.getByRole("textbox", { name: "What should each run do?" }), "check");
  const laptop = page.getByRole("checkbox", { name: /loopy · local/ });
  await laptop.click();
  await page.getByRole("checkbox", { name: /loopy · remote/ }).click();
  await expect.element(page.getByRole("button", { name: "Start 0 runs" })).toBeDisabled();
  expect(actions.start).not.toHaveBeenCalled();
  await laptop.click();
  await page.getByRole("button", { name: "Start 1 run" }).click();
  expect(actions.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: local,
    input: {
      id: "review",
      revision: 3,
      environmentId: local,
      projectId: app.id,
      request: "check",
      profileName: "Loopy",
      batchId: expect.any(String),
      targets: [
        {
          environmentId: local,
          projectId: app.id,
          workspaceRoot: app.workspaceRoot,
          fingerprint: "f".repeat(64),
        },
      ],
    },
  });
});
