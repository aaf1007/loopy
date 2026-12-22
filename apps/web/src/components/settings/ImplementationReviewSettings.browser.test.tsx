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
import {
  claudeReviewDestination,
  textGeneratorReviewDestination,
} from "@t3tools/shared/implementationReview";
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

import { ImplementationReviewSettings } from "./ImplementationReviewSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";

const missingProjectFile = Atom.make(AsyncResult.initial<never, never>());
const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("project");
const claude = ProviderInstanceId.make("claudeAgent");
const reviewer = {
  instanceId: claude,
  model: "claude-review",
  destination: claudeReviewDestination({}).id,
};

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

const provider = (id: string, model: string) =>
  ({
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(id),
    enabled: true,
    installed: true,
    version: "test",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-22T00:00:00.000Z",
    models: [{ slug: model, name: model, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  }) as ServerProvider;

function Panel({ project }: { readonly project: boolean }) {
  const [group] = useSettingsProjectGroups();
  return (
    <SettingsScopeProvider
      search={project ? { project: group!.projectKey } : {}}
      onChange={() => {}}
    >
      <ImplementationReviewSettings />
    </SettingsScopeProvider>
  );
}

async function setup(options: {
  readonly settings?: ServerSettingsPatch;
  readonly project?: boolean;
  readonly providers?: ReadonlyArray<ServerProvider>;
}) {
  state.settings = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, options.settings ?? {});
  state.providers = [
    ...(options.providers ?? [provider("codex", "gpt-5.5"), provider(claude, reviewer.model)]),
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

const picker = page.getByRole("button", { name: "Automatic reviewer" });
const approved = () =>
  state.settings.projectSettingsOverrides[projectId]?.implementationReviewModelSelection;

describe("implementation review settings", () => {
  it("is off until one project approves a reviewer, and turns off again", async () => {
    await using _screen = await setup({ project: true });
    await expect.element(picker).toHaveTextContent("Choose a reviewer");
    await expect.element(page.getByRole("button", { name: "Turn off" })).not.toBeInTheDocument();

    await userEvent.click(picker);
    // Codex cannot prove that it reviews without tools, so it is not offered.
    await expect.element(page.getByRole("option", { name: /gpt-5.5/ })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("option", { name: /claude-review/ }));
    await expect.element(picker).toHaveTextContent(reviewer.model);
    expect(approved()).toEqual(reviewer);
    expect(state.settings.implementationReviewModelSelection).toBeNull();

    await userEvent.click(page.getByRole("button", { name: "Turn off" }));
    await expect.element(picker).toHaveTextContent("Choose a reviewer");
    expect(approved() ?? null).toBeNull();
  });

  it("approves nothing for all projects at once", async () => {
    await using _screen = await setup({});
    await expect.element(page.getByText("Set per project")).toBeVisible();
    await expect.element(picker).not.toBeInTheDocument();
  });

  it("does not show a value saved for the whole environment as this project's approval", async () => {
    await using _screen = await setup({
      project: true,
      settings: { implementationReviewModelSelection: reviewer },
    });
    await expect.element(picker).toHaveTextContent("Choose a reviewer");
  });

  it.each([
    ["an address that has changed since", "https://router.test/token-one/v1"],
    ["no address", null],
  ])("asks again about an approval of %s", async (_name, approvedUrl) => {
    const router = ProviderInstanceId.make("router");
    const generator = {
      kind: "openaiCompatible",
      label: "Router",
      baseUrl: "https://router.test/token-two/v1",
      apiKey: "",
      enabled: true,
    } as const;
    const selection = { instanceId: router, model: "meta/llama-5" };
    const current = textGeneratorReviewDestination(generator).id;
    await using _screen = await setup({
      project: true,
      settings: {
        textGenerators: { [router]: generator },
        projectSettingsOverrides: {
          [projectId]: {
            implementationReviewModelSelection: {
              ...selection,
              ...(approvedUrl === null
                ? {}
                : {
                    destination: textGeneratorReviewDestination({
                      ...generator,
                      baseUrl: approvedUrl,
                    }).id,
                  }),
            },
          },
        },
      },
    });
    const address = `router.test (${current.slice(0, 8)})`;
    await expect
      .element(page.getByText(/which is not the address you approved/))
      .toHaveTextContent(
        `Router sends to ${address}, which is not the address you approved. Reviews do not run until you approve it.`,
      );
    await expect.element(page.getByText(/token-/)).not.toBeInTheDocument();
    expect(state.save).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Approve address" }));
    await expect.element(page.getByText(`Sends to ${address}.`, { exact: true })).toBeVisible();
    expect(approved()).toEqual({ ...selection, destination: current });
  });

  it("says why reviews cannot run", async () => {
    await using screen = await setup({
      project: true,
      providers: [provider("codex", "gpt-5.5")],
    });
    await expect.element(page.getByText(/^No provider here can review/)).toBeVisible();
    state.settings = applyServerSettingsPatch(state.settings, {
      projectSettingsOverrides: { [projectId]: { implementationReviewModelSelection: reviewer } },
    });
    await screen.rerender(<Panel project />);
    await expect
      .element(page.getByText(/Reviews do not run until you choose another/))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Turn off" }));
    expect(approved() ?? null).toBeNull();
  });
});
