import { EnvironmentId, ProjectId, type StudioSummary } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WorkflowLibrary } from "./WorkflowLibrary";
import type { WorkflowLibraryProject } from "./workflowLibrary.logic";

const rpc = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("~/state/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/server")>()),
  serverEnvironment: { studioList: rpc.list },
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: (command: unknown) => command }));

const project = (environment: string, id: string, title: string): WorkflowLibraryProject => ({
  environmentId: EnvironmentId.make(environment),
  projectId: ProjectId.make(id),
  title,
  environmentLabel: environment === "laptop" ? "Laptop" : "VPS",
  workspaceRoot: `/code/${id}`,
});
const summary = (id: string, name: string, updatedAt: number): StudioSummary => ({
  id,
  name,
  revision: 1,
  archived: false,
  updatedAt,
});
const projects = [project("laptop", "web", "Web"), project("vps", "api", "API")];
const fullPage = Array.from({ length: 100 }, (_, index) =>
  summary(`s${index}`, `Step ${index}`, 1),
);

function setup() {
  rpc.list.mockReset();
  rpc.list.mockImplementation(
    async ({
      environmentId,
      input,
    }: {
      environmentId: string;
      input: { projectId: string; after?: string };
    }) => {
      if (environmentId === "vps") return { _tag: "Failure" };
      return {
        _tag: "Success",
        value: input.after === undefined ? fullPage : [summary("w1", "Release", 9)],
      };
    },
  );
}

it("reads every page of each project, says which project failed, and opens a workflow's canvas", async () => {
  setup();
  await using screen = await render(
    <div style={{ height: 600 }} className="flex flex-col">
      <WorkflowLibrary projects={projects} scope={{}} onScopeChange={vi.fn()} />
    </div>,
  );

  const release = screen.getByRole("link", { name: /Release/ });
  await expect
    .element(release)
    .toHaveAttribute("href", "/studio?env=laptop&project=web&workflow=w1");
  expect(rpc.list).toHaveBeenCalledWith({
    environmentId: "laptop",
    input: { projectId: "web", after: "s99" },
  });
  await expect
    .element(screen.getByRole("alert").getByText("Could not load the workflows of API."))
    .toBeVisible();

  const search = screen.getByRole("searchbox", { name: "Search workflows" });
  await userEvent.fill(search, "release");
  await expect
    .element(screen.getByRole("link"))
    .toHaveAttribute("href", "/studio?env=laptop&project=web&workflow=w1");
  await cdp().send("Input.imeSetComposition", { text: "た", selectionStart: 1, selectionEnd: 1 });
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toHaveValue("");
  await cdp().send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");

  rpc.list.mockClear();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  await vi.waitFor(() =>
    expect(rpc.list).toHaveBeenCalledWith({ environmentId: "vps", input: { projectId: "api" } }),
  );
});
