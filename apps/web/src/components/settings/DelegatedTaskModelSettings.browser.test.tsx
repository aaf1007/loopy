import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import type { Project } from "../../types";

const state = vi.hoisted(() => ({
  settings: undefined as unknown as ServerSettings,
  providers: [] as ServerProvider[],
  projects: [] as Project[],
  save: vi.fn<(request: { input: { patch: ServerSettingsPatch } }) => Promise<unknown>>(),
}));

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({ environments: environments() })) as never,
  readEnvironment: (() => environments()[0]) as never,
  usePrimaryEnvironmentId: () => environmentId,
  useEnvironmentProviders: (() => new Map([[environmentId, state.providers]])) as never,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: (() => state.projects) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentsWithScope: (() => new Set([environmentId])) as never,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.save) as never,
}));
vi.mock(import("../files/projectFilesQueryState"), async (original) => ({
  ...(await original()),
  getProjectFileQueryAtom: () => missingProjectFile,
}));

import { DelegatedTaskModelSettings } from "./DelegatedTaskModelSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";

const missingProjectFile = Atom.make(AsyncResult.initial<never, never>());
const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("project");
const codex = ProviderInstanceId.make("codex");
const strong = {
  instanceId: codex,
  model: "gpt-5.5",
  options: [{ id: "reasoningEffort", value: "high" }],
};
const cheap = { instanceId: codex, model: "gpt-5.4-mini" };

const environments = () => [
  {
    environmentId,
    label: "Laptop",
    connection: { phase: "connected" },
    serverConfig: {
      settings: state.settings,
      providers: state.providers,
      environment: { platform: { machine: "laptop" }, capabilities: {} },
    },
  },
];

function Panel({ project }: { readonly project: boolean }) {
  const [group] = useSettingsProjectGroups();
  return (
    <SettingsScopeProvider
      search={project ? { project: group!.projectKey } : {}}
      onChange={() => {}}
    >
      <DelegatedTaskModelSettings />
    </SettingsScopeProvider>
  );
}

async function setup(options: { readonly settings?: ServerSettingsPatch; project?: boolean }) {
  state.settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, options.settings ?? {});
  state.providers = [
    {
      instanceId: codex,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: "test",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-22T00:00:00.000Z",
      models: [strong.model, cheap.model].map((slug) => ({
        slug,
        name: slug,
        isCustom: false,
        capabilities: null,
      })),
      slashCommands: [],
      skills: [],
    },
  ];
  state.projects = [
    {
      id: projectId,
      environmentId,
      title: "Loopy",
      workspaceRoot: "/work/loopy",
      defaultModelSelection: null,
      createdAt: "2026-12-22T00:00:00.000Z",
      updatedAt: "2026-12-22T00:00:00.000Z",
      scripts: [],
    } as Project,
  ];
  const content = () => <Panel project={options.project ?? false} />;
  const screen = await render(content());
  state.save.mockReset().mockImplementation(async ({ input }) => {
    state.settings = applyServerSettingsPatch(state.settings, input.patch);
    await screen.rerender(content());
    return AsyncResult.success(state.settings);
  });
  return screen;
}

const separateModel = (role: string) =>
  page.getByRole("switch", { name: `Use a separate model for ${role} tasks` });
const model = (role: string) => page.getByRole("button", { name: `Model for ${role} tasks` });

describe("delegated task model settings", () => {
  it("turns one role on and off without touching the others", async () => {
    await using _screen = await setup({
      settings: { delegatedImplementationModelSelection: strong, defaultModelSelection: cheap },
    });
    await expect.element(model("Implementation")).toHaveTextContent(strong.model);
    await expect.element(separateModel("Review")).not.toBeChecked();

    await userEvent.click(separateModel("Review"));
    await expect.element(model("Review")).toHaveTextContent(cheap.model);
    expect(state.settings.delegatedReviewModelSelection).toEqual(cheap);
    expect(state.settings.delegatedImplementationModelSelection).toEqual(strong);

    await userEvent.click(separateModel("Review"));
    await expect.element(separateModel("Review")).not.toBeChecked();
    expect(state.settings.delegatedReviewModelSelection).toBeNull();
    expect(state.settings.delegatedImplementationModelSelection).toEqual(strong);
  });

  it("overrides one role for a project, says which value wins, and resets to the environment's", async () => {
    await using _screen = await setup({
      settings: {
        delegatedImplementationModelSelection: strong,
        delegatedReviewModelSelection: cheap,
      },
      project: true,
    });
    await expect.element(separateModel("Review")).toBeChecked();

    await userEvent.click(separateModel("Review"));
    await expect.element(separateModel("Review")).not.toBeChecked();
    // Off here is the project's own choice, so the environment's default must not come back.
    expect(state.settings.projectSettingsOverrides[projectId]).toEqual({
      delegatedReviewModelSelection: null,
    });
    expect(state.settings.delegatedReviewModelSelection).toEqual(cheap);

    await userEvent.click(
      page.getByRole("button", { name: /Show where this value comes from/ }).nth(2),
    );
    const layers = page.getByRole("dialog").getByRole("listitem");
    await expect.element(layers.nth(0)).toHaveTextContent("ProjectParent thread's model");
    await expect.element(layers.nth(1)).toHaveTextContent(`Environment${cheap.model}`);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(page.getByRole("button", { name: /^Reset/ }));
    await expect.element(model("Review")).toHaveTextContent(cheap.model);
    expect(state.settings.projectSettingsOverrides[projectId]).toBeUndefined();
  });

  it("keeps showing a default that cannot run and says its tasks will fail", async () => {
    const gone = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "opus" };
    await using _screen = await setup({ settings: { delegatedReviewModelSelection: gone } });
    await expect
      .element(
        page.getByText(
          "This provider is not available on this environment. These tasks fail to start until you choose another model.",
        ),
      )
      .toBeVisible();
    await expect.element(separateModel("Review")).toBeChecked();
    expect(state.settings.delegatedReviewModelSelection).toEqual(gone);
  });
});
