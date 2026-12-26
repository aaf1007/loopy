import { useState } from "react";
import { EnvironmentId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { it, expect, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { act, render } from "../../../test/render";
import { StudioEditor } from "./StudioEditor";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { createNode, emptyHistory, type Graph, type History, type Step } from "./studio.logic";
import type { StudioModels } from "./StudioModels";
import { useProjectPathSearch } from "~/state/queries";

const rpc = vi.hoisted(() => ({ readFile: vi.fn(), writeFile: vi.fn() }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: (command: unknown) => command }));
vi.mock("~/state/filesystem", () => ({
  useFilesystemReadAccess: () => ({ canReadFiles: true }),
}));
vi.mock("~/state/queries", () => ({ useProjectPathSearch: vi.fn() }));

vi.mock("~/state/projects", async () => {
  const { Atom } = await import("effect/reactivity");
  const draft = Atom.make(null);
  return {
    projectEnvironment: {
      readFileForEdit: rpc.readFile,
      writeFile: rpc.writeFile,
      optimisticFile: () => draft,
    },
  };
});

const entries = deriveProviderInstanceEntries(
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
const catalog = {
  environmentId: null,
  entries,
  options: () => new Map(entries.map((entry) => [entry.instanceId, entry.models])),
};
const models: StudioModels = {
  steps: catalog,
  ask: { ...catalog, fallback: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" } },
};

const source = {
  environmentId: EnvironmentId.make("local"),
  cwd: "/example",
  destination: "Project",
  live: true,
  supported: true,
};
/** Escapes that must close nothing: a held key repeating, and two ways an input method claims one. */
const strayEscapes = [{ repeat: true }, { isComposing: true }, { keyCode: 229 }];
const press = (init: KeyboardEventInit) =>
  act(() =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }),
    ),
  );

function Harness({ width = 900, graph = emptyHistory.present }: { width?: number; graph?: Graph }) {
  const [history, write] = useState({ ...emptyHistory, present: graph });
  return (
    <div style={{ width, height: 650 }} className="flex flex-col">
      <ConfirmDialogHost />
      <StudioEditor history={history} write={write} />
    </div>
  );
}

it("edits a node without routing text shortcuts to the graph and restores focus on escape", async () => {
  await using screen = await render(<Harness />);
  await screen.getByRole("button", { name: "Add node", exact: true }).click();
  await page.getByRole("button", { name: "Agent", exact: true }).click();
  const name = screen.getByRole("textbox", { name: "Name", exact: true });
  await expect.element(name).toHaveFocus();
  await name.fill("Plan!");
  await userEvent.keyboard("{Backspace}");
  await expect.element(name).toHaveValue("Plan");
  await screen.getByRole("button", { name: "Expand" }).click();
  await userEvent.keyboard("{Escape}");
  await expect.element(name).toHaveValue("Plan");
  for (const stray of strayEscapes) {
    await press(stray);
    await expect.element(name).toHaveValue("Plan");
  }
  await userEvent.keyboard("{Escape}");
  const node = screen.getByRole("group", { name: /Plan/ });
  await expect.element(node).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(name).toHaveValue("Plan");
  await screen.getByRole("button", { name: "Undo" }).click();
  await expect.element(name).toHaveValue("Agent");
});
it("keeps the selected step above the inspector on narrow screens", async () => {
  await using screen = await render(<Harness width={390} />);
  await screen.getByRole("button", { name: "Add node", exact: true }).click();
  await page.getByRole("button", { name: "Approval", exact: true }).click();
  await screen.getByRole("textbox", { name: "First outcome" }).fill("Revise");
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Choose distinct outcome labels.");
  await expect.element(screen.getByRole("combobox", { name: "1 · Revise" })).toBeInTheDocument();
  await expect.element(screen.getByRole("combobox", { name: "2 · Revise" })).toBeInTheDocument();
  const node = screen.getByRole("group", { name: /Approval/ });
  const inspector = screen.getByRole("complementary");
  await expect.element(inspector).toBeVisible();
  await expect.element(node).toBeVisible();
  expect(node.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    inspector.element().getBoundingClientRect().top,
  );
});

it("cancels the topmost control, confirms redirects and undoes a reset", async () => {
  const [agent, left, right] = [
    createNode("agent", "Draft", { x: 200, y: 0 }),
    createNode("stop", "Finish", { x: 0, y: 200 }),
    createNode("validation", "Verify", { x: 400, y: 200 }),
  ] as const;
  const graph: Graph = {
    nodes: [agent, left, right],
    links: [{ from: agent.id, port: "next", to: left.id }],
  };
  await using screen = await render(<Harness graph={graph} />);
  await screen.getByRole("group", { name: "1 · Draft", exact: true }).click();
  const next = screen.getByRole("combobox", { name: "Next step" });
  await next.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(next).toHaveTextContent("2 · Finish");
  for (const action of ["Cancel", "Confirm"]) {
    (next.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    const verify = page.getByRole("option", { name: "3 · Verify" });
    await expect.element(verify).toBeVisible();
    await userEvent.keyboard("{ArrowDown}");
    if (!verify.element().hasAttribute("data-highlighted")) await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("heading", { name: /Replace the route/ }))
      .toHaveTextContent("Replace the route to 2 · Finish?");
    await page.getByRole("button", { name: action, exact: true }).click();
    await expect.element(next).toHaveTextContent(action === "Cancel" ? "2 · Finish" : "3 · Verify");
  }
  await screen.getByRole("button", { name: "Reset draft" }).click();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect.element(screen.getByText("Build your workflow")).toBeVisible();
  await screen.getByRole("button", { name: "Undo" }).click();
  await screen.getByRole("group", { name: "1 · Draft", exact: true }).click();
  await expect.element(next).toHaveTextContent("3 · Verify");
});

it("fits the full revision route when opening a workflow beside its timeline", async () => {
  const guide = createNode("instructions", "Guidance", { x: -245, y: 0 });
  const author = createNode("agent", "Draft", { x: 60, y: 0 });
  const gate = createNode("approval", "Review", { x: 60, y: 200 });
  const graph: Graph = {
    nodes: [guide, author, gate],
    links: [
      { from: guide.id, port: "guidance", to: author.id },
      { from: author.id, port: "next", to: gate.id },
      { from: gate.id, port: "second", to: author.id },
    ],
  };
  await using screen = await render(<Harness width={550} graph={graph} />);
  const canvas = screen.container.querySelector(".react-flow")!;
  await expect.element(screen.getByRole("group", { name: "3 · Review" })).toBeVisible();
  const revision = screen
    .getByTestId(`rf__edge-${gate.id}/second/${author.id}`)
    .getByText("Revise");
  await expect.element(revision).toBeInTheDocument();
  await expect
    .poll(() => revision.element().getBoundingClientRect().right)
    .toBeLessThanOrEqual(canvas.getBoundingClientRect().right);
});

it("fits 50 steps with a return route and moves a focused step by keyboard", async () => {
  const nodes = Array.from({ length: 50 }, (_, i) =>
    createNode("agent", "Task " + (i + 1), { x: (i % 10) * 260, y: Math.floor(i / 10) * 150 }),
  );
  const graph: Graph = { nodes, links: [{ from: nodes[49]!.id, port: "next", to: nodes[9]!.id }] };
  await using screen = await render(<Harness graph={graph} />);
  const last = screen.getByRole("group", { name: "50 · Task 50", exact: true });
  await expect.element(last).toBeVisible();
  await screen.getByRole("button", { name: "Fit view" }).click();
  const canvas = screen.container.querySelector(".react-flow")!;
  const route = canvas.querySelector<SVGPathElement>(".react-flow__edge-path")!;
  await expect.element(route).toBeInTheDocument();
  expect(route.getBoundingClientRect().right).toBeLessThanOrEqual(
    canvas.getBoundingClientRect().right,
  );
  const node = last.element() as HTMLElement;
  const start = node.style.transform;
  node.focus({ preventScroll: true });
  await userEvent.keyboard("{ArrowRight}");
  expect(node.style.transform).not.toBe(start);
  await screen.getByRole("button", { name: "Undo" }).click();
  expect(node.style.transform).toBe(start);
});

it("keeps a step's chosen model through other edits and flags one this server can't run", async () => {
  const review = createNode("agent", "Review", { x: 0, y: 0 });
  const removed = { instanceId: ProviderInstanceId.make("removed"), model: "old-model" };
  const ship: Step = {
    ...createNode("agent", "Ship", { x: 0, y: 200 }),
    settings: { kind: "agent", fresh: false, model: removed },
  };
  let graph: Graph = { nodes: [review, ship], links: [] };
  function Models() {
    const [history, setHistory] = useState({ ...emptyHistory, present: graph });
    return (
      <div style={{ width: 1000, height: 720 }} className="flex flex-col">
        <StudioEditor
          history={history}
          write={(next) => {
            graph = next.present;
            setHistory(next);
          }}
          models={models}
          processes={{ current: "w", open: vi.fn(), items: [] }}
        />
      </div>
    );
  }
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await using screen = await render(<Models />);
  const settings = () => graph.nodes.find((node) => node.id === review.id)?.settings;
  await screen.getByRole("group", { name: /Review/ }).click();
  const picker = screen.getByRole("button", { name: "Model", exact: true });
  await expect.element(picker).toHaveTextContent("Default model");
  await expect
    .element(
      screen.getByText("Uses the conversation’s model, or the project default when run manually."),
    )
    .toBeVisible();
  await picker.click();
  await page.getByRole("button", { name: "Claude", exact: true }).click();
  await page.getByRole("option", { name: /Claude Sonnet/ }).click();
  await expect.element(picker).toHaveTextContent("Sonnet");
  const sonnet = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-sonnet" };
  expect(settings()).toEqual({ kind: "agent", fresh: false, model: sonnet });
  await screen.getByRole("combobox", { name: "Conversation" }).click();
  await page.getByRole("option", { name: "Separate agent thread" }).click();
  expect(settings()).toEqual({ kind: "agent", fresh: true, model: sonnet });
  await screen.getByRole("button", { name: "Use the default model" }).click();
  await expect.element(picker).toHaveTextContent("Default model");
  expect(settings()).toEqual({ kind: "agent", fresh: true });
  await screen.getByRole("button", { name: "Undo" }).click();
  await expect.element(picker).toHaveTextContent("Sonnet");

  const unavailable =
    "This model’s provider is unavailable here. Enable it or choose another model before running.";
  await screen.getByRole("group", { name: /Ship/ }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent(unavailable);
  await screen.getByRole("button", { name: "Check workflow" }).click();
  await expect
    .element(
      page.getByRole("dialog").getByRole("button", { name: `Ship ${unavailable}`, exact: true }),
    )
    .toBeVisible();
});

it("won't send Ask Agent a chosen model whose provider went away until another is chosen", async () => {
  const ask = vi.fn(async () => null);
  const step = createNode("agent", "Draft", { x: 0, y: 0 });
  const remaining = entries.filter((entry) => entry.instanceId !== "claudeAgent");
  function Ask() {
    const [catalog, setCatalog] = useState(models);
    const [history, write] = useState<History>({
      ...emptyHistory,
      present: { nodes: [step], links: [] },
    });
    return (
      <div style={{ width: 1000, height: 720 }} className="flex flex-col">
        <button
          type="button"
          onClick={() => setCatalog({ ...models, ask: { ...models.ask, entries: remaining } })}
        >
          Remove Claude
        </button>
        <StudioEditor
          history={history}
          write={write}
          ask={ask}
          models={catalog}
          source={{
            environmentId: EnvironmentId.make("local"),
            cwd: "/example",
            destination: "Project",
            live: true,
            supported: true,
          }}
        />
      </div>
    );
  }
  await using screen = await render(<Ask />);
  await screen.getByRole("button", { name: "Ask Agent", exact: true }).click();
  await screen.getByRole("button", { name: "Ask Agent model" }).click();
  await page.getByRole("button", { name: "Claude", exact: true }).click();
  await page.getByRole("option", { name: /Claude Sonnet/ }).click();
  await screen.getByRole("textbox", { name: "Message" }).fill("Add a review");
  const send = screen.getByRole("button", { name: "Send", exact: true });
  await expect.element(send).toBeEnabled();
  await screen.getByRole("button", { name: "Remove Claude" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("This model’s provider is unavailable here. Choose another model.");
  await expect.element(send).toBeDisabled();
  await screen.getByRole("button", { name: "Use the default model" }).click();
  await expect.element(send).toBeEnabled();
  expect(ask).not.toHaveBeenCalled();
});

it("closes Ask Agent's model picker before the chat", async () => {
  await using screen = await render(
    <div style={{ width: 1000, height: 720 }} className="flex flex-col">
      <StudioEditor
        history={emptyHistory}
        write={vi.fn()}
        ask={vi.fn()}
        models={models}
        source={source}
      />
    </div>,
  );
  const open = screen.getByRole("button", { name: "Ask Agent", exact: true });
  await open.click();
  const message = screen.getByRole("textbox", { name: "Message" });
  await screen.getByRole("button", { name: "Ask Agent model" }).click();
  const claude = page.getByRole("button", { name: "Claude", exact: true });
  await expect.element(claude).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(claude).not.toBeInTheDocument();
  await expect.element(message).toBeVisible();

  await act(() => (message.element() as HTMLElement).focus());
  for (const stray of strayEscapes) {
    await press(stray);
    await expect.element(message).toHaveFocus();
  }
  await userEvent.keyboard("{Escape}");
  await expect.element(message).not.toBeInTheDocument();
  await expect.element(open).toHaveFocus();
});

it("clears the file search before closing the picker", async () => {
  vi.mocked(useProjectPathSearch).mockReturnValue({
    entries: [],
    error: null,
    isPending: false,
    refresh: vi.fn(),
    truncated: false,
  } as never);
  const guide = createNode("instructions", "Rules", { x: 0, y: 0 });
  await using screen = await render(
    <div style={{ width: 900, height: 650 }} className="flex flex-col">
      <StudioEditor
        history={{ ...emptyHistory, present: { nodes: [guide], links: [] } }}
        write={vi.fn()}
        source={source}
      />
    </div>,
  );
  await screen.getByRole("group", { name: /Rules/ }).click();
  await screen.getByRole("button", { name: "Browse instruction files" }).click();
  const search = page.getByRole("searchbox", { name: "Search by file or folder" });
  await search.fill("guide");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Browse instruction files" }))
    .toBeVisible();
});

it("keeps an inspector available to a reader and blocks keyboard and mouse changes", async () => {
  const node = createNode("agent", "Review", { x: 100, y: 100 });
  const history = { ...emptyHistory, present: { nodes: [node], links: [] } };
  const changes: Graph[] = [];
  await using screen = await render(
    <div style={{ width: 850, height: 650 }} className="flex flex-col">
      <StudioEditor
        readOnly
        history={history}
        processes={{ current: "w", open: vi.fn(), items: [] }}
        models={models}
        write={(next) => changes.push(next.present)}
      />
    </div>,
  );
  const step = screen.getByRole("group", { name: /Review/ });
  await step.click();
  await expect
    .element(screen.getByRole("textbox", { name: "Name", exact: true }))
    .toHaveAttribute("readonly");
  await expect.element(screen.getByRole("button", { name: "Add node" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Model", exact: true })).toBeDisabled();
  step.element().focus();
  await userEvent.keyboard("{Delete}{ArrowRight}");
  expect(changes).toHaveLength(0);
});

it("follows a guidance link to the owning project's file while keeping file writes separately guarded", async () => {
  vi.clearAllMocks();
  const agent = createNode("agent", "Review", { x: 0, y: 0 });
  const guide = {
    ...createNode("instructions", "Rules", { x: 0, y: 170 }),
    sourcePath: "apps/AGENTS.md",
  };
  rpc.readFile.mockResolvedValue({
    _tag: "Success",
    value: { contents: "Original", revision: "v1", truncated: false },
  });
  await using screen = await render(
    <div style={{ width: 900, height: 650 }} className="flex flex-col">
      <StudioEditor
        history={{
          ...emptyHistory,
          present: {
            nodes: [agent, guide],
            links: [{ from: guide.id, to: agent.id, port: "guidance" }],
          },
        }}
        write={vi.fn()}
        source={{
          environmentId: EnvironmentId.make("remote"),
          cwd: "/example",
          destination: "Project",
          live: true,
          supported: true,
        }}
      />
    </div>,
  );
  await screen.getByRole("group", { name: "1 · Review", exact: true }).click();
  await screen.getByRole("button", { name: /Guidance.*apps\/AGENTS.md/ }).click();
  expect(rpc.readFile).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Open file" }).click();
  await expect.element(page.getByRole("dialog").getByText("Read only")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Edit file" })).not.toBeInTheDocument();
  expect(rpc.readFile).toHaveBeenCalledWith({
    environmentId: "remote",
    input: { cwd: "/example", relativePath: "apps/AGENTS.md", forEdit: true },
  });
  await page.getByRole("button", { name: "Done" }).click();
  expect(rpc.writeFile).not.toHaveBeenCalled();
});

it("routes a condition, registers a hook and opens a reusable process from the inspector", async () => {
  const open = vi.fn();
  function Rules() {
    const [history, write] = useState({
      ...emptyHistory,
      present: {
        ...emptyHistory.present,
        nodes: [
          createNode("condition", "Route", { x: 0, y: 0 }),
          createNode("hook", "Audit", { x: 0, y: 200 }),
          createNode("process", "Ship", { x: 0, y: 400 }),
        ],
      } as Graph,
    });
    return (
      <div style={{ width: 1000, height: 720 }} className="flex flex-col">
        <StudioEditor
          history={history}
          write={write}
          processes={{
            current: "parent",
            open,
            items: ["parent", "child", "archive"].map((id) => ({
              id,
              name: id,
              updatedAt: 0,
              revision: 1,
              archived: id === "archive",
            })),
          }}
        />
      </div>
    );
  }
  await using screen = await render(<Rules />);
  const select = async (name: string, option: string) => {
    await screen.getByRole("combobox", { name, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  await screen.getByRole("group", { name: /Route/ }).click();
  await select("Compare", "Original request");
  await screen.getByRole("textbox", { name: "Value" }).fill("urgent");
  await screen.getByRole("button", { name: "Check workflow" }).click();
  await page.getByRole("button", { name: /Connect both outcomes/ }).click();
  await expect.element(screen.getByRole("textbox", { name: "Value" })).toHaveValue("urgent");
  await screen.getByRole("group", { name: /Audit/ }).click();
  await select("When to run", "After a decision");
  await select("Action", "Record a note");
  await expect.element(screen.getByRole("combobox", { name: "Next step" })).not.toBeInTheDocument();
  await screen.getByRole("group", { name: /Ship/ }).click();
  await select("Run process", "child");
  await screen.getByRole("button", { name: "Open linked workflow" }).click();
  expect(open).toHaveBeenCalledWith("child");
  await screen.getByRole("button", { name: "Undo" }).click();
  await expect
    .element(screen.getByRole("combobox", { name: "Run process" }))
    .toHaveTextContent("Steps on this node");
});

it("configures an automatic trigger beside its start mode and flags a second one", async () => {
  const start = createNode("trigger", "Nightly", { x: 0, y: 0 });
  const other: Step = {
    ...createNode("trigger", "Hook", { x: 0, y: 300 }),
    settings: { kind: "trigger", on: "any", automation: { type: "webhook" } },
  };
  let graph: Graph = { nodes: [start, other], links: [] };
  function Triggers() {
    const [history, setHistory] = useState({ ...emptyHistory, present: graph });
    return (
      <div style={{ width: 1000, height: 720 }} className="flex flex-col">
        <StudioEditor
          history={history}
          write={(next) => {
            graph = next.present;
            setHistory(next);
          }}
          processes={{ current: "w", open: vi.fn(), items: [] }}
        />
      </div>
    );
  }
  await using screen = await render(<Triggers />);
  const settings = () => graph.nodes.find((node) => node.id === start.id)?.settings;
  const select = async (name: string, option: string) => {
    await screen.getByRole("combobox", { name, exact: true }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };
  await screen.getByRole("group", { name: /Nightly/ }).click();
  await select("Also start automatically", "On a schedule");
  const daily = { type: "schedule", schedule: { type: "daily", time: "09:00" } } as const;
  expect(settings()).toEqual({ kind: "trigger", on: "any", automation: daily });
  await expect
    .element(screen.getByText("Saving never starts it; activate it in Automations."))
    .toBeVisible();
  await screen.getByRole("button", { name: "Sun", exact: true }).click();
  await screen.getByRole("button", { name: "Sat", exact: true }).click();
  expect(settings()).toEqual({
    kind: "trigger",
    on: "any",
    automation: { type: "schedule", schedule: { ...daily.schedule, weekdays: [1, 2, 3, 4, 5] } },
  });
  await select("Start when", "Run manually");
  expect(settings()).toMatchObject({ on: "manual", automation: { type: "schedule" } });
  await select("Also start automatically", "New GitHub issue");
  const labels = screen.getByRole("textbox", { name: "Labels" });
  await labels.fill("bug, triage, bug");
  await screen.getByRole("textbox", { name: "Search filter" }).click();
  expect(settings()).toEqual({
    kind: "trigger",
    on: "manual",
    automation: { type: "issues", labels: ["bug", "triage"] },
  });

  await screen.getByRole("button", { name: "Check workflow" }).click();
  await expect
    .element(
      page
        .getByRole("dialog")
        .getByRole("button", { name: /Use one automatic trigger per workflow/ }),
    )
    .toBeVisible();
  await userEvent.keyboard("{Escape}");
  await select("Also start automatically", "Off");
  expect(settings()).toEqual({ kind: "trigger", on: "manual" });
});
