import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type BotDirectory,
  type BotDocument,
  type BotWrite,
  type ServerProvider,
} from "@t3tools/contracts";
import { createModelCapabilities, createModelSelection } from "@t3tools/shared/model";
import type { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";

const state = vi.hoisted(() => ({
  providers: null as unknown as Atom.Writable<ReadonlyArray<ServerProvider>>,
  document: null as BotDocument | null,
  directory: null as BotDirectory | null,
  save: vi.fn(),
  openDraft: vi.fn(),
}));

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () =>
    [
      { environmentId: "laptop", id: "cue", title: "Cue", workspaceRoot: "/repo/cue" },
      { environmentId: "other", id: "shop", title: "Shop", workspaceRoot: "/repo/shop" },
    ] as never,
}));
vi.mock(import("../../hooks/useHandleNewThread"), async (original) => ({
  ...(await original()),
  useNewThreadHandler: () => state.openDraft,
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const providers = Atom.make<ReadonlyArray<ServerProvider>>([]).pipe(Atom.keepAlive);
  state.providers = providers;
  const empty = Atom.make(null);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: (() => empty) as never,
      settingsValueAtom: (() => empty) as never,
      providersValueAtom: (() => providers) as never,
    } as never,
  };
});
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({
    environmentId: "laptop",
    label: "Laptop",
    serverConfig: {
      scratchWorkspaceRoot: "/home/me/scratch",
      environment: { capabilities: { botProjectChats: true, botTeams: true } },
    },
  })) as never,
}));
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((query: unknown) => ({
    data: query ? state.document : null,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));
// Directory, writes and Home launch stand in for the host; selectDraftBot stays real.
vi.mock(import("./useBots"), async (original) => ({
  ...(await original()),
  useBots: (() => ({
    data: state.directory,
    manage: true,
    available: true,
    error: null,
    refresh: vi.fn(),
  })) as never,
  useBotWrite: (() => ({ save: state.save, saving: false, error: "", reset: () => {} })) as never,
  useOpenBotHome: (() => vi.fn()) as never,
}));

import {
  useComposerDraftStore,
  deriveEffectiveComposerModelState,
  DraftId,
} from "~/composerDraftStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { getComposerProviderState } from "../chat/composerProviderState";
import BotDialog from "./BotDialog";
import type { BotPanel } from "./botPanel";

const environmentId = EnvironmentId.make("laptop");
const codex = ProviderInstanceId.make("codex");
const codexDriver = ProviderDriverKind.make("codex");
const levels = [
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "Extra High"],
] as const;
const model = (slug: string, name: string, count: number) => ({
  slug,
  name,
  isCustom: false,
  capabilities: createModelCapabilities({
    optionDescriptors: [
      {
        id: "reasoningEffort",
        label: "Reasoning",
        type: "select",
        currentValue: "medium",
        options: levels
          .slice(0, count)
          .map(([id, label]) => ({ id, label, ...(id === "medium" && { isDefault: true }) })),
      },
    ],
  }),
});
const provider: ServerProvider = {
  instanceId: codex,
  driver: codexDriver,
  displayName: "Codex",
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-01T00:00:00.000Z",
  models: [model("gpt-5.5", "GPT-5.5", 4), model("gpt-5.4-mini", "GPT-5.4 Mini", 3)],
  slashCommands: [],
  skills: [],
};
const bot: BotDocument = {
  id: "6f3a2b8e-3d8b-4c71-9a42-1f0d2c9b7e15",
  revision: 2,
  name: "Jira Scout",
  avatar: "Scout",
  modelSelection: { instanceId: codex, model: "gpt-5.5" },
  soul: "Prepare up to three stand-up bullets.",
  enabled: true,
  memoryMode: "ask",
  grants: [],
  notes: [],
};

async function setup(document: BotDocument | null) {
  state.document = document;
  state.openDraft.mockReset().mockResolvedValue({ draftId: "draft" });
  state.directory = { connectors: [], bots: [] };
  state.save.mockReset().mockImplementation(async (input: BotWrite) => ({
    id: input.type === "update" ? input.id : "0b6f8a51-27a4-4f3e-8c2d-5e9a7b1c4d20",
    revision: 1,
  }));
  await act(async () => appAtomRegistry.set(state.providers, [provider]));
}

function renderDialog(target: BotPanel) {
  return render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <BotDialog target={target} close={() => {}} />
    </RegistryContext.Provider>,
  );
}

const dialog = () => page.getByRole("dialog");
const effort = (level: string) => dialog().getByRole("button", { name: level, exact: true });

async function chooseModel(name: RegExp) {
  await userEvent.click(dialog().getByRole("button", { name: "Model for new chats" }));
  await userEvent.click(page.getByRole("option", { name }));
}

async function chooseEffort(from: string, to: string) {
  await userEvent.click(effort(from));
  await userEvent.click(page.getByRole("menuitemradio", { name: to, exact: true }));
  await expect.element(effort(to)).toBeVisible();
}

async function save(label: string) {
  const calls = state.save.mock.calls.length;
  await userEvent.click(dialog().getByRole("button", { name: label }));
  await vi.waitFor(() => expect(state.save).toHaveBeenCalledTimes(calls + 1));
  return (state.save.mock.lastCall![0] as Extract<BotWrite, { profile: unknown }>).profile
    .modelSelection;
}

it("keeps an uploaded picture and only replaces it when a pixel mascot is selected", async () => {
  const picture =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  await setup({ ...bot, avatar: picture });
  await using _screen = await renderDialog({ environmentId, botId: bot.id });
  const form = dialog();
  await expect.element(form.getByLabelText("Name")).toHaveValue(bot.name);
  expect(form.element().querySelector("img")?.getAttribute("src")).toBe(picture);
  const newName = "Project Scout";
  await userEvent.fill(form.getByLabelText("Name"), newName);
  await save("Save changes");
  expect(state.save.mock.lastCall![0]).toMatchObject({
    profile: { avatar: picture, name: newName },
  });
  const shapes = new Set<string>();
  for (const name of [
    "Sunny",
    "Bolt",
    "Scout",
    "Clover",
    "Pip",
    "Echo",
    "Comet",
    "Bean",
    "Dot",
    "Nova",
    "Bloom",
    "Chip",
  ]) {
    const option = form.getByRole("button", { name, exact: true });
    const face = option.element().querySelector('svg[viewBox="0 0 16 16"] path');
    expect(face).not.toBeNull();
    shapes.add(face!.getAttribute("d")!);
  }
  expect(shapes.size).toBe(12);
  await form.getByRole("button", { name: "Coral", exact: true }).click();
  await form.getByRole("button", { name: "Bolt", exact: true }).click();
  await save("Save changes");
  expect(state.save.mock.lastCall![0]).toMatchObject({
    profile: { avatar: "Bolt", character: { face: "Bolt", color: "#f55d69" }, name: newName },
  });
});

it("offers each model's effort levels and saves the pick with the bot", async () => {
  await setup(bot);
  await using _screen = await renderDialog({ environmentId, botId: bot.id });

  // A bot saved before effort existed shows its model's default and keeps saving none.
  await expect.element(effort("Medium")).toBeVisible();
  await userEvent.fill(dialog().getByLabelText("Name"), "Stand-up Scout");
  expect(await save("Save changes")).toStrictEqual({ instanceId: codex, model: "gpt-5.5" });

  // A model without the chosen level starts at its own default.
  await chooseEffort("Medium", "Extra High");
  await chooseModel(/GPT-5\.4 Mini/);
  await expect.element(effort("Medium")).toBeVisible();
  expect(await save("Save changes")).toStrictEqual({ instanceId: codex, model: "gpt-5.4-mini" });

  await userEvent.click(effort("Medium"));
  await expect
    .element(page.getByRole("menuitemradio", { name: "Extra High" }))
    .not.toBeInTheDocument();
  await userEvent.click(page.getByRole("menuitemradio", { name: "High", exact: true }));
  // Picking the same model again keeps its level.
  await chooseModel(/GPT-5\.4 Mini/);
  await expect.element(effort("High")).toBeVisible();
  expect(await save("Save changes")).toStrictEqual({
    instanceId: codex,
    model: "gpt-5.4-mini",
    options: [{ id: "reasoningEffort", value: "high" }],
  });

  await userEvent.click(dialog().getByRole("button", { name: "Use chat default" }));
  await expect.element(effort("High")).not.toBeInTheDocument();
  expect(await save("Save changes")).toBeNull();
});

it.each(["bot", "coding"] as const)("creates a %s in the same form", async (kind) => {
  await setup(null);
  await using _screen = await renderDialog({ environmentId });
  const form = dialog();
  await form.getByLabelText("Name").fill("Scout");
  const button = (name: string) => form.getByRole("button", { name, exact: true });
  await button("Coding agent").click();
  await expect.element(button("Bolt")).toHaveAttribute("aria-pressed", "true");
  await button("Dot").click();
  await button("Berry").click();
  await button("Bot").click();
  if (kind === "coding") {
    await form.getByLabelText(/Instructions/).fill("Find relevant details.");
    await button("Coding agent").click();
    await button("Choose project").click();
    await expect.element(form.getByRole("combobox")).toHaveTextContent("Cue");
    await button("Back").click();
    await expect.element(form.getByLabelText(/Instructions/)).toHaveValue("Find relevant details.");
    await button("Choose project").click();
    expect(state.save).not.toHaveBeenCalled();
  }
  await save(kind === "coding" ? "Create agent" : "Create bot");
  expect(state.save.mock.lastCall![0]).toMatchObject({
    type: "create",
    profile: {
      name: "Scout",
      kind,
      character: { face: "Dot", color: "#ed67b2" },
      soul: kind === "bot" ? "No additional instructions." : "Find relevant details.",
      ...(kind === "coding" && { autoDelegate: true }),
    },
  });
  if (kind === "bot") return expect(state.openDraft).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(state.openDraft).toHaveBeenCalledWith(
      scopeProjectRef(environmentId, ProjectId.make("cue")),
      expect.objectContaining({
        envMode: "worktree",
        branch: "HEAD",
        bot: expect.objectContaining({ connectorAccess: "none" }),
      }),
    ),
  );
});

it("starts the new bot's chat with its saved effort", async () => {
  await setup(null);
  const draftId = DraftId.make("bot-effort-draft");
  const projectId = ProjectId.make("project");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(environmentId, projectId), draftId, {
      threadId: ThreadId.make("bot-effort-thread"),
    });
  await using _screen = await renderDialog({ environmentId, projectId, draftId });

  await expect
    .element(dialog().getByRole("button", { name: "Model for new chats" }))
    .toHaveTextContent("Chat default");
  await expect.element(effort("Medium")).not.toBeInTheDocument();
  await userEvent.fill(dialog().getByLabelText("Name"), "Jira Scout");
  await userEvent.fill(dialog().getByLabelText("Soul"), "Flag blockers first.");
  await chooseModel(/GPT-5\.5/);
  await chooseEffort("Medium", "High");
  const high = createModelSelection(codex, "gpt-5.5", [{ id: "reasoningEffort", value: "high" }]);
  expect(await save("Create coding agent")).toStrictEqual(high);
  expect(state.save.mock.lastCall![0]).toMatchObject({
    profile: { kind: "coding", autoDelegate: true },
  });

  // What the composer dispatches for the chat's first turn.
  await vi.waitFor(() =>
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.bot?.home).toBe(false),
  );
  const effective = deriveEffectiveComposerModelState({
    draft: useComposerDraftStore.getState().getComposerDraft(draftId),
    threadStarted: false,
    providers: [provider],
    selectedProvider: codexDriver,
    selectedInstanceId: codex,
    threadModelSelection: null,
    projectModelSelection: null,
    settings: DEFAULT_UNIFIED_SETTINGS,
  });
  const { modelOptionsForDispatch } = getComposerProviderState({
    provider: codexDriver,
    model: effective.selectedModel,
    models: provider.models,
    modelOptions: effective.modelOptions?.[codex],
  });
  expect(createModelSelection(codex, effective.selectedModel, modelOptionsForDispatch)).toEqual(
    high,
  );
});

it.each(["bot", "coding"] as const)(
  "adds a private %s without copying any access",
  async (kind) => {
    await setup(null);
    const lead = { ...bot, pending: 0, toolCount: 1, needsReview: false, homeThreadId: null };
    state.directory = { connectors: [], bots: [lead] };
    await using _screen = await renderDialog({ environmentId, memberOf: lead.id });
    const form = dialog();
    await form.getByText(kind === "bot" ? "Bot" : "Coding agent", { exact: true }).click();
    await form.getByLabelText("Name").fill("Scout");
    await form.getByLabelText("Soul").fill("Check this task.");
    await expect.element(form.getByRole("button", { name: "Add teammate" })).toBeDisabled();
    await form.getByLabelText("Role").fill("Tester");
    await expect.element(form.getByText("Connectors")).not.toBeInTheDocument();
    await expect.element(form.getByText("Suggest memories")).not.toBeInTheDocument();
    await expect
      .element(form.getByText("Delegate independent work automatically"))
      .not.toBeInTheDocument();
    await save("Add teammate");
    expect(state.save.mock.lastCall![0]).toMatchObject({
      type: "addTeammate",
      lead: { id: lead.id, revision: lead.revision },
      role: "Tester",
      profile: { name: "Scout", kind, grants: [], memoryMode: "manual" },
    });
  },
);

it("keeps the starter identity private and rejects duplicate names on this team", async () => {
  await setup(null);
  const lead = {
    ...bot,
    name: "Bolt",
    pending: 0,
    toolCount: 1,
    needsReview: false,
    homeThreadId: null,
  };
  const scout = {
    ...lead,
    name: "Scout",
    id: "d776f57d-25db-4eb7-a1fd-ef3b3fcc0328",
    membership: { leadId: lead.id, role: "Testing" },
  };
  state.directory = { connectors: [], bots: [lead], teammates: [scout] };
  await using _screen = await renderDialog({ environmentId, memberOf: lead.id, docked: true });
  const form = dialog();
  await expect.element(form.getByRole("button", { name: /^Scout ·/ })).not.toBeInTheDocument();
  await form.getByRole("button", { name: "Next character" }).click();
  await form.getByLabelText("Name").fill("sCOUt");
  await form.getByLabelText("Instructions").fill("Review the change.");
  await form.getByRole("button", { name: "Add teammate" }).click();
  await expect
    .element(form.getByRole("alert"))
    .toHaveTextContent("That name is taken on this team.");
  expect(state.save).not.toHaveBeenCalled();
  await form.getByLabelText("Name").fill("Oak");
  await form.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: "Testing" }).click();
  await save("Add teammate");
  expect(state.save.mock.lastCall![0]).toMatchObject({
    type: "addTeammate",
    role: "Testing",
    profile: {
      kind: "coding",
      name: "Oak",
      character: { face: "Bloom" },
      grants: [],
      memoryMode: "manual",
    },
  });
});

it("lists only this lead's team and removes a specific identity reversibly", async () => {
  await setup(null);
  const lead = {
    ...bot,
    name: "Loopy",
    pending: 0,
    toolCount: 0,
    needsReview: false,
    homeThreadId: null,
  };
  const scout = {
    ...lead,
    id: "one",
    name: "Scout",
    membership: { leadId: lead.id, role: "Research" },
  };
  state.directory = {
    connectors: [],
    bots: [lead],
    teammates: [
      scout,
      { ...scout, id: "two", membership: { leadId: "another", role: "Review" } },
      { ...scout, id: "three", enabled: false },
    ],
  };
  await using _screen = await renderDialog({ environmentId, teamFor: lead.id });
  await expect.element(dialog().getByText(/Review/)).not.toBeInTheDocument();
  for (const [name, id, enabled] of [
    ["Remove", "one", false],
    ["Restore", "three", true],
  ] as const) {
    await dialog().getByRole("button", { name, exact: true }).click();
    expect(state.save.mock.lastCall![0]).toEqual({
      type: "enable",
      id,
      revision: scout.revision,
      enabled,
      leadId: lead.id,
    });
  }
});

it.each([
  ["loopy", "Scout", "coding", "Scout", "Code review"],
  ["bolt", "Scout", "coding", "Scout", "Testing"],
  ["bolt", "Patch", "coding", "Sunny", "Builds"],
  ["loopy", "Echo", "bot", "Echo", "Writing"],
] as const)("gives %s a fresh %s profile", async (starter, name, kind, avatar, role) => {
  await setup(null);
  state.directory = {
    connectors: [],
    bots: [
      {
        ...bot,
        starter,
        pending: 0,
        toolCount: 0,
        needsReview: false,
        homeThreadId: null,
      },
    ],
  };
  await using _screen = await renderDialog({ environmentId, memberOf: bot.id, docked: true });
  await dialog()
    .getByRole("button", { name: new RegExp("^" + name + " · ") })
    .click();
  await save("Add teammate");
  expect(state.save.mock.lastCall![0]).toMatchObject({
    type: "addTeammate",
    role,
    profile: {
      name,
      avatar,
      ...(name === "Scout" &&
        starter === "loopy" && { character: { face: "Scout", color: "#f5b72c" } }),
      ...(name === "Patch" && { character: { face: "Comet", color: "#f55d69" } }),
      kind,
      grants: [],
      memoryMode: "manual",
      modelSelection: null,
    },
  });
});
