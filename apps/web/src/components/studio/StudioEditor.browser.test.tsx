import { useState } from "react";
import { EnvironmentId } from "@t3tools/contracts";
import { it, expect, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { StudioEditor } from "./StudioEditor";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { createNode, emptyHistory, type Graph } from "./studio.logic";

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

it("keeps an inspector available to a reader and blocks keyboard and mouse changes", async () => {
  const node = createNode("agent", "Review", { x: 100, y: 100 });
  const history = { ...emptyHistory, present: { nodes: [node], links: [] } };
  const changes: Graph[] = [];
  await using screen = await render(
    <div style={{ width: 850, height: 650 }} className="flex flex-col">
      <StudioEditor readOnly history={history} write={(next) => changes.push(next.present)} />
    </div>,
  );
  const step = screen.getByRole("group", { name: /Review/ });
  await step.click();
  await expect
    .element(screen.getByRole("textbox", { name: "Name", exact: true }))
    .toHaveAttribute("readonly");
  await expect.element(screen.getByRole("button", { name: "Add node" })).toBeDisabled();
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
