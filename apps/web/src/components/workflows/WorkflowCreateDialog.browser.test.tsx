import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { createRef, useImperativeHandle, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { createNode, edit } from "../studio/studio.logic";
import type { StudioLibrary } from "../studio/studioLibrary";
import { StudioSession } from "../studio/StudioSession";
import { useStudioLibrary } from "../studio/useStudioLibrary";
import { WorkflowCreateDialog } from "./WorkflowCreateDialog";

const rpc = vi.hoisted(() => ({
  navigate: vi.fn(),
  ask: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  write: vi.fn(),
  import: vi.fn(),
}));
vi.mock("~/state/filesystem", () => ({ useFilesystemReadAccess: () => ({ canReadFiles: true }) }));
vi.mock("~/state/queries", () => ({ useProjectPathSearch: vi.fn() }));
vi.mock("~/state/projects", () => ({ projectEnvironment: {} }));
vi.mock("~/state/server", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const { DEFAULT_SERVER_SETTINGS, ProviderDriverKind, ProviderInstanceId } =
    await import("@t3tools/contracts");
  const old = Atom.make({ environment: { capabilities: {} }, settings: {} });
  const current = Atom.make({
    environment: {
      capabilities: {
        studioAgent: true,
        studioChoices: true,
        studioStorage: true,
        studioModels: true,
      },
    },
    settings: { workflowsEnabled: true },
  });
  const settings = Atom.make({
    ...DEFAULT_SERVER_SETTINGS,
    textGenerationModelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt" },
  });
  const providers = Atom.make([
    {
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      enabled: true,
      installed: true,
      version: null,
      status: "ready" as const,
      auth: { status: "authenticated" as const },
      checkedAt: "2026-12-01T00:00:00.000Z",
      models: [{ slug: "gpt", name: "GPT", isCustom: false, capabilities: {} }],
      slashCommands: [],
      skills: [],
    },
  ]);
  const permission = (id: string) => (id === "reader" ? Atom.make(false) : Atom.make(true));
  return {
    ...(await importOriginal<typeof import("~/state/server")>()),
    serverEnvironment: {
      configValueAtom: (id: string) => (id === "old" ? old : current),
      settingsValueAtom: () => settings,
      providersValueAtom: () => providers,
      studioAsk: Object.assign(rpc.ask, { permissionAtom: permission }),
      studioImport: Object.assign(rpc.import, { permissionAtom: permission }),
      studioList: rpc.list,
      studioGet: rpc.get,
      studioWrite: Object.assign(rpc.write, { permissionAtom: permission }),
    },
  };
});
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: (command: unknown) => command }));
vi.mock("~/state/entities", () => ({ useProject: () => ({ title: "Loopy" }) }));
vi.mock("~/state/shell", () => ({ useEnvironmentShellStatus: () => "live" }));
vi.mock("~/state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/environments")>()),
  useEnvironments: () => ({
    isReady: false,
    presentationById: new Map(),
    environments: [{ environmentId: "remote", label: "Build box" }],
  }),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => rpc.navigate,
}));

const handle = createRef<StudioLibrary>();
function Probe({ environmentId }: { environmentId: string }) {
  const [project] = useState(() =>
    scopeProjectRef(EnvironmentId.make(environmentId), ProjectId.make("same")),
  );
  const { book } = useStudioLibrary(project);
  useImperativeHandle(handle, () => book, [book]);
  return null;
}
function view(environmentId: string, onClose = vi.fn()) {
  return (
    <StudioSession>
      <ConfirmDialogHost />
      <Probe environmentId={environmentId} />
      <WorkflowCreateDialog
        environmentId={EnvironmentId.make(environmentId)}
        projectId={ProjectId.make("same")}
        onClose={onClose}
      />
    </StudioSession>
  );
}
const button = (name: string | RegExp) => page.getByRole("button", { name });
const studio = (workflow?: string) => ({
  to: "/studio",
  search: { env: "remote", project: "same", ...(workflow ? { workflow } : {}) },
});

it("starts a blank canvas, keeping an unsaved draft until its discard is confirmed", async () => {
  vi.clearAllMocks();
  const onClose = vi.fn();
  await using _ = await render(view("remote", onClose));
  await expect.element(page.getByText("Loopy · Build box")).toBeVisible();
  // A description no canvas claimed must not reach the next blank one.
  handle.current!.request({ id: "", question: "Left over" });
  const draft = handle.current!.document("")!.history;
  handle.current!.edit(
    "",
    edit(draft, { type: "add", node: createNode("agent", "Kept", { x: 0, y: 0 }) }).history,
  );
  await expect.element(button("Open draft")).toBeVisible();
  await button(/Start from scratch/).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(rpc.navigate).not.toHaveBeenCalled();
  expect(handle.current!.document("")!.history.present.nodes).toHaveLength(1);
  await button(/Start from scratch/).click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect.poll(() => rpc.navigate.mock.calls).toEqual([[studio()]]);
  expect(handle.current!.document("")!.history.present.nodes).toHaveLength(0);
  expect(handle.current!.last).toBe("");
  expect(handle.current!.snapshot().intent).toBeUndefined();
  await expect.poll(() => onClose.mock.calls.length).toBe(1);
});

it("hands a description to Ask Agent on a blank canvas instead of calling it from the dialog", async () => {
  vi.clearAllMocks();
  await using _ = await render(view("remote"));
  await button(/Describe with AI/).click();
  await expect.element(button("Ask Agent model")).toHaveTextContent("GPT");
  const draft = button("Draft workflow");
  await expect.element(draft).toBeDisabled();
  await page
    .getByRole("textbox", { name: "What should this workflow do?" })
    .fill("Plan, then build");
  await draft.click();
  await expect.poll(() => rpc.navigate.mock.calls).toEqual([[studio()]]);
  expect(handle.current!.snapshot().intent).toEqual({ id: "", question: "Plan, then build" });
  expect(rpc.ask).not.toHaveBeenCalled();
});

it("saves a template under a free name, keeping its request across a retry, and opens it", async () => {
  vi.clearAllMocks();
  rpc.list.mockResolvedValue({
    _tag: "Success",
    value: [{ id: "a", name: "Review first", revision: 1, archived: false, updatedAt: 0 }],
  });
  rpc.import
    .mockResolvedValueOnce({ _tag: "Failure", cause: Cause.die("Connection lost.") })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { id: "b", name: "Review first 2", revision: 1, archived: false, updatedAt: 0 },
    });
  await using _ = await render(view("remote"));
  await button(/Use a template/).click();
  await expect.poll(() => handle.current!.snapshot().items?.length).toBe(1);
  await button(/^Review first/).click();
  await expect
    .element(page.getByRole("textbox", { name: "Workflow name" }))
    .toHaveValue("Review first 2");
  await button("Create workflow").click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("Connection lost.");
  await button("Create workflow").click();
  await expect.poll(() => rpc.navigate.mock.calls).toEqual([[studio("b")]]);
  const [first, second] = rpc.import.mock.calls.map(([call]) => call);
  expect(first).toEqual(second);
  expect(first).toMatchObject({
    environmentId: "remote",
    input: { projectId: "same", name: "Review first 2", bundle: { format: "loopy-studio/v1" } },
  });
  expect(handle.current!.last).toBe("b");
});

it("keeps a blank canvas on servers that can't save, ask or run TypeScript, and says why", async () => {
  vi.clearAllMocks();
  rpc.list.mockResolvedValue({ _tag: "Success", value: [] });
  {
    await using _ = await render(view("old"));
    await expect.element(button(/Start from scratch/)).toBeEnabled();
    for (const option of ["Describe with AI", "Use a template"])
      await expect.element(button(`${option} Update this server to use this.`)).toBeDisabled();
    await expect.element(button(/Write in TypeScript/)).toBeDisabled();
    await expect.element(page.getByRole("link", { name: "Settings → Labs" })).toBeVisible();
  }
  await using _ = await render(view("remote"));
  await button(/Write in TypeScript/).click();
  expect(rpc.navigate).toHaveBeenCalledWith({
    to: "/workflows",
    search: { env: "remote", definitions: true },
  });
});

it("lets a reader see what creating needs without starting anything", async () => {
  vi.clearAllMocks();
  await using _ = await render(view("reader"));
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("You can view workflows on this server but not create them.");
  for (const option of [/Start from scratch/, /Describe with AI/, /Use a template/])
    await expect.element(button(option)).toBeDisabled();
});
