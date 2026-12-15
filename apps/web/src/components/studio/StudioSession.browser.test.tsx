import { createContext, use } from "react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, type ScopedProjectRef } from "@t3tools/contracts";
import { it, expect, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { StudioSession, useStudioSession } from "./StudioSession";
import { createNode, edit, emptyHistory } from "./studio.logic";

import { StudioLibrary } from "./studioLibrary";
vi.mock("~/state/environments", () => ({
  useEnvironments: () => ({ isReady: false, presentationById: new Map() }),
}));
const State = createContext({ live: true, missing: "" });
vi.mock("~/state/shell", () => ({
  useEnvironmentShellStatus: () => (use(State).live ? "live" : "synchronizing"),
}));
vi.mock("~/state/entities", () => ({
  useProject: (ref: ScopedProjectRef) => (ref.environmentId === use(State).missing ? null : ref),
}));

const local = scopeProjectRef(EnvironmentId.make("local"), ProjectId.make("same"));
const remote = scopeProjectRef(EnvironmentId.make("remote"), ProjectId.make("same"));
function Draft({ project }: { project: ScopedProjectRef }) {
  const { book, state } = useStudioSession(
    project,
    () =>
      new StudioLibrary(project.projectId, {
        get: async () => null,
        list: async () => [],
        write: async () => null,
      }),
  );
  const history = state.docs.get("")?.history ?? emptyHistory;
  return (
    <button
      type="button"
      onClick={() =>
        book.edit(
          "",
          edit(history, {
            type: "add",
            node: createNode("agent", project.environmentId, { x: 0, y: 0 }),
          }).history,
        )
      }
    >
      {history.present.nodes[0]?.name ?? "Empty"}
    </button>
  );
}
function view(project: ScopedProjectRef | null, live = true, missing = "") {
  return (
    <State value={{ live, missing }}>
      <StudioSession>
        {project && <Draft key={project.environmentId} project={project} />}
      </StudioSession>
    </State>
  );
}
it("retains the right draft across navigation and outages and discards only confirmed removals", async () => {
  await using screen = await render(view(local));
  const warn = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(warn()).toBe(false);
  const draft = screen.getByRole("button");
  await draft.click();
  expect(warn()).toBe(true);
  await screen.rerender(view(remote));
  await expect.element(draft).toHaveTextContent("Empty");
  await draft.click();
  await screen.rerender(view(null, false, "remote"));
  await screen.rerender(view(remote, false, "remote"));
  await expect.element(draft).toHaveTextContent("remote");
  await screen.rerender(view(local, true, "remote"));
  await expect.element(draft).toHaveTextContent("local");
  await screen.rerender(view(remote));
  await expect.element(draft).toHaveTextContent("Empty");
  await screen.rerender(view(local));
  await expect.element(draft).toHaveTextContent("local");
  await screen.rerender(<div />);
  expect(warn()).toBe(false);
  await screen.rerender(view(local));
  await expect.element(draft).toHaveTextContent("Empty");
});
