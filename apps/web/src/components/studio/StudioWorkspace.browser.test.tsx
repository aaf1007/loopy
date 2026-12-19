import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { createRef, StrictMode, useImperativeHandle } from "react";
import { it, expect, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { StudioSession } from "./StudioSession";
import { StudioWorkspace } from "./StudioWorkspace";
import { createNode } from "./studio.logic";
import type { StudioLibrary } from "./studioLibrary";
import { useStudioLibrary } from "./useStudioLibrary";

const rpc = vi.hoisted(() => ({
  ask: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  write: vi.fn(),
}));
vi.mock("~/state/filesystem", () => ({ useFilesystemReadAccess: () => ({ canReadFiles: true }) }));
vi.mock("~/state/queries", () => ({ useProjectPathSearch: vi.fn() }));
vi.mock("~/state/projects", () => ({ projectEnvironment: {} }));
vi.mock("~/state/server", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const { DEFAULT_SERVER_SETTINGS, ProviderDriverKind, ProviderInstanceId } =
    await import("@t3tools/contracts");
  const old = Atom.make({ environment: { capabilities: {} } });
  const current = Atom.make({
    environment: {
      capabilities: {
        studioAgent: true,
        studioStorage: true,
        studioSources: true,
        studioModels: true,
      },
    },
  });
  const settings = Atom.make({
    ...DEFAULT_SERVER_SETTINGS,
    textGenerationModelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.5",
    },
  });
  const providers = Atom.make(
    [
      ["codex", "Codex", "gpt-5.5", "GPT-5.5"],
      ["claudeAgent", "Claude", "claude-sonnet", "Claude Sonnet"],
    ].map(([id, displayName, slug, name]) => ({
      instanceId: ProviderInstanceId.make(id!),
      driver: ProviderDriverKind.make(id!),
      displayName: displayName!,
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-12-01T00:00:00.000Z",
      models: [{ slug: slug!, name: name!, isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
    })),
  );
  const reader = Atom.make(false);
  const writer = Atom.make(true);
  return {
    ...(await importOriginal<typeof import("~/state/server")>()),
    serverEnvironment: {
      configValueAtom: (id: string) => (id === "old" ? old : current),
      settingsValueAtom: () => settings,
      providersValueAtom: () => providers,
      studioAsk: Object.assign(rpc.ask, {
        permissionAtom: (id: string) => (id === "reader" ? reader : writer),
      }),
      studioList: rpc.list,
      studioGet: rpc.get,
      studioWrite: Object.assign(rpc.write, {
        permissionAtom: (id: string) => (id === "reader" ? reader : writer),
      }),
    },
  };
});
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: (command: unknown) => command }));
vi.mock("~/state/entities", () => ({ useProject: () => ({}) }));
vi.mock("~/state/shell", () => ({ useEnvironmentShellStatus: () => "live" }));
vi.mock("~/state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/environments")>()),
  useEnvironments: () => ({ isReady: false, presentationById: new Map() }),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
}));

function view(environmentId: string, workflow?: string, live = true) {
  const project = scopeProjectRef(EnvironmentId.make(environmentId), ProjectId.make("same"));
  return (
    <StudioSession>
      <div style={{ height: 650, width: 960 }} className="flex flex-col">
        <StudioWorkspace
          project={project}
          cwd="/example"
          destination={environmentId}
          live={live}
          workflow={workflow}
          header={null}
        />
      </div>
    </StudioSession>
  );
}

it("keeps a legacy environment session-only without attempting a storage command", async () => {
  vi.clearAllMocks();
  await using screen = await render(view("old"));
  await expect.element(screen.getByText("Session draft · Lost on reload")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Add node" })).toBeEnabled();
  await expect
    .element(screen.getByRole("button", { name: "Save", exact: true }))
    .not.toBeInTheDocument();
  expect(screen.getByText("Ask Agent").query()).toBeNull();
  expect(rpc.list).not.toHaveBeenCalled();
  expect(rpc.write).not.toHaveBeenCalled();
});
it("allows inspection of a reader's linked graph and keeps the environment fixed", async () => {
  vi.clearAllMocks();
  const item = { id: "a", name: "First", revision: 1, archived: false, updatedAt: 0 };
  rpc.list.mockResolvedValue({ _tag: "Success", value: [item] });
  rpc.get.mockResolvedValue({
    _tag: "Success",
    value: {
      ...item,
      format: 1,
      graph: { nodes: [createNode("agent", "Review", { x: 0, y: 0 })], links: [] },
    },
  });
  await using screen = await render(view("reader", "a"));
  expect(screen.getByText("Ask Agent").query()).toBeNull();
  await expect.element(screen.getByText("Read only")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Add node" })).toBeDisabled();
  expect(rpc.get).toHaveBeenCalledWith({
    environmentId: "reader",
    input: { projectId: "same", id: "a" },
  });
  await screen.getByRole("group", { name: /Review/ }).click();
  await expect
    .element(screen.getByRole("textbox", { name: "Name", exact: true }))
    .toHaveAttribute("readonly");
  expect(rpc.write).not.toHaveBeenCalled();
});
it("preserves an unacknowledged edit through a reconnect and retries it on the original server", async () => {
  vi.clearAllMocks();
  const item = { id: "a", name: "First", revision: 1, archived: false, updatedAt: 0 };
  rpc.list.mockResolvedValue({ _tag: "Success", value: [item] });
  rpc.get.mockResolvedValue({
    _tag: "Success",
    value: {
      ...item,
      format: 1,
      graph: { nodes: [createNode("agent", "Review", { x: 0, y: 0 })], links: [] },
    },
  });
  rpc.write.mockResolvedValueOnce({ _tag: "Failure" }).mockResolvedValueOnce({
    _tag: "Success",
    value: { status: "saved", summary: { ...item, revision: 2 } },
  });
  await using screen = await render(view("remote", "a"));
  await screen.getByRole("group", { name: /Review/ }).click();
  const name = screen.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Pending edit");
  await screen.getByRole("button", { name: "Expand" }).click();
  await expect.element(screen.getByText("Not saved")).toBeVisible();
  await screen.rerender(view("remote", "a", false));
  await expect.element(name).toHaveValue("Pending edit");
  await screen.rerender(view("remote", "a"));
  await screen.getByRole("button", { name: "Retry" }).click();
  await expect.element(screen.getByText("Saved", { exact: true })).toBeInTheDocument();
  expect(rpc.write.mock.calls[0]).toEqual(rpc.write.mock.calls[1]);
  expect(rpc.write.mock.calls[0]?.[0]).toMatchObject({
    environmentId: "remote",
    input: { projectId: "same", id: "a", revision: 1 },
  });
});

it("keeps a node proposal separate from the live canvas and invalidates it after a manual edit", async () => {
  vi.clearAllMocks();
  const step = createNode("agent", "Draft spec", { x: 0, y: 0 });
  const item = { id: "w", name: "Planning", revision: 1, archived: false, updatedAt: 0 };
  rpc.list.mockResolvedValue({ _tag: "Success", value: [item] });
  rpc.get.mockResolvedValue({
    _tag: "Success",
    value: { ...item, format: 1, graph: { nodes: [step], links: [] } },
  });
  rpc.write.mockResolvedValue({
    _tag: "Success",
    value: { status: "saved", summary: { ...item, revision: 2 } },
  });
  rpc.ask.mockResolvedValue({
    _tag: "Success",
    value: {
      message: "A clearer title.",
      upsert: [{ ...step, name: "Draft a plan" }],
      configure: [{ id: step.id, settings: { kind: "agent", fresh: true } }],
      connect: [],
      remove: [],
      disconnect: [],
    },
  });
  await using screen = await render(view("remote", "w"));
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  await screen.getByRole("group", { name: /Draft spec/ }).click();
  await button("Ask about this node").click();
  await screen.getByRole("textbox", { name: "Message" }).fill("Rename this step");
  await button("Send").click();
  await expect.element(button("Apply changes")).toBeEnabled();
  await expect.element(screen.getByText("Separate agent thread")).toBeVisible();
  expect(rpc.ask.mock.calls[0]?.[0]).toMatchObject({
    environmentId: "remote",
    input: { projectId: "same", focus: step.id },
  });
  expect(rpc.write).not.toHaveBeenCalled();
  await button("Close chat").click();
  await screen.getByRole("group", { name: /Draft spec/ }).click();
  await screen.getByRole("textbox", { name: "Name", exact: true }).fill("Manual change");
  await button("Ask Agent").click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(button("Apply changes")).toBeDisabled();
});

it("asks the project's model until another is chosen and names the chosen one when it fails", async () => {
  vi.clearAllMocks();
  const step = createNode("agent", "Draft spec", { x: 0, y: 0 });
  const item = { id: "w", name: "Planning", revision: 1, archived: false, updatedAt: 0 };
  rpc.list.mockResolvedValue({ _tag: "Success", value: [item] });
  rpc.get.mockResolvedValue({
    _tag: "Success",
    value: { ...item, format: 1, graph: { nodes: [step], links: [] } },
  });
  rpc.ask
    .mockResolvedValueOnce({
      _tag: "Success",
      value: {
        message: "It looks complete.",
        upsert: [],
        configure: [],
        connect: [],
        remove: [],
        disconnect: [],
      },
    })
    .mockResolvedValueOnce({ _tag: "Failure" });
  await using screen = await render(view("remote", "w"));
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  await button("Ask Agent").click();
  const picker = button("Ask Agent model");
  await expect.element(picker).toHaveTextContent("GPT-5.5");
  const message = screen.getByRole("textbox", { name: "Message" });
  await message.fill("Is anything missing?");
  await button("Send").click();
  await expect.element(screen.getByText("It looks complete.")).toBeVisible();
  expect(rpc.ask.mock.calls[0]?.[0].input).not.toHaveProperty("modelSelection");
  await picker.click();
  await page.getByRole("button", { name: "Claude", exact: true }).click();
  await page.getByRole("option", { name: /Claude Sonnet/ }).click();
  await expect.element(picker).toHaveTextContent("Sonnet");
  await message.fill("Add a review step");
  await button("Send").click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "Couldn’t get a reply from the chosen model. Check the connection and its provider, or choose another model.",
    );
  expect(rpc.ask.mock.calls[1]?.[0].input.modelSelection).toEqual({
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-sonnet",
  });
});

const handle = createRef<StudioLibrary>();
const remote = scopeProjectRef(EnvironmentId.make("remote"), ProjectId.make("same"));
function Probe() {
  const { book } = useStudioLibrary(remote);
  useImperativeHandle(handle, () => book, [book]);
  return null;
}
function queued(workspace: boolean) {
  return (
    <StrictMode>
      <StudioSession>
        <Probe />
        {workspace && (
          <div style={{ height: 650, width: 960 }} className="flex flex-col">
            <StudioWorkspace
              project={remote}
              cwd="/example"
              destination="remote"
              live
              workflow={undefined}
              header={null}
            />
          </div>
        )}
      </StudioSession>
    </StrictMode>
  );
}

it("asks once for a description handed over by the New Workflow dialog and leaves applying to the user", async () => {
  vi.clearAllMocks();
  rpc.list.mockResolvedValue({ _tag: "Success", value: [] });
  const plan = createNode("agent", "Plan the change", { x: 0, y: 0 });
  rpc.ask.mockResolvedValue({
    _tag: "Success",
    value: {
      message: "A one-step plan.",
      upsert: [plan],
      configure: [],
      connect: [],
      remove: [],
      disconnect: [],
    },
  });
  const model = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-sonnet" };
  await using screen = await render(queued(false));
  handle.current!.remember("");
  handle.current!.request({ id: "", question: "Plan, then build", model });
  await screen.rerender(queued(true));
  const apply = screen.getByRole("button", { name: "Apply changes" });
  await expect.element(apply).toBeEnabled();
  await expect.element(screen.getByText("A one-step plan.")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Ask Agent model" }))
    .toHaveTextContent("Sonnet");
  expect(rpc.ask).toHaveBeenCalledTimes(1);
  expect(rpc.ask.mock.calls[0]?.[0]).toMatchObject({
    environmentId: "remote",
    input: {
      projectId: "same",
      question: "Plan, then build",
      graph: { nodes: [], links: [] },
      history: [],
      modelSelection: model,
    },
  });
  expect(handle.current!.snapshot().intent).toBeUndefined();
  expect(handle.current!.document("")?.history.present.nodes).toHaveLength(0);
  await apply.click();
  await expect.element(screen.getByRole("group", { name: /Plan the change/ })).toBeVisible();
  await expect.element(screen.getByText("Unsaved · This window only")).toBeVisible();
  expect(rpc.write).not.toHaveBeenCalled();
});
