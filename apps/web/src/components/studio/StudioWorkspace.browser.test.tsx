import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { it, expect, vi } from "vite-plus/test";
import "~/index.css";
import { render } from "../../../test/render";
import { StudioSession } from "./StudioSession";
import { StudioWorkspace } from "./StudioWorkspace";
import { createNode } from "./studio.logic";

const rpc = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  write: vi.fn(),
}));
vi.mock("~/state/filesystem", () => ({ useFilesystemReadAccess: () => ({ canReadFiles: true }) }));
vi.mock("~/state/queries", () => ({ useProjectPathSearch: vi.fn() }));
vi.mock("~/state/projects", () => ({ projectEnvironment: {} }));
vi.mock("~/state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const old = Atom.make({ environment: { capabilities: {} } });
  const current = Atom.make({
    environment: { capabilities: { studioStorage: true, studioSources: true } },
  });
  const reader = Atom.make(false);
  const writer = Atom.make(true);
  return {
    serverEnvironment: {
      configValueAtom: (id: string) => (id === "old" ? old : current),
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
vi.mock("~/state/environments", () => ({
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
