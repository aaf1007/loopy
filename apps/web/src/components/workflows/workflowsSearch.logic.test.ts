import { describe, expect, it } from "vite-plus/test";

import {
  readWorkflowsSearch,
  studioLeadsToLibrary,
  workflowPaneState,
  workflowsTabSearch,
  workflowsView,
} from "./workflowsSearch.logic";

const issue = { kind: "issue", key: "i412" };
const transcript = { thread: "workflow:ab" };

describe("the Workflows address", () => {
  it.each([
    ["a bare address", {}, "library"],
    ["a tab", { tab: "automations" }, "automations"],
    ["a run, whatever tab it names", { run: "r1", tab: "library" }, "runs"],
    ["an old pane link", { run: "r1", pane: [issue, transcript], tab: "0" }, "runs"],
    ["the definition files", { definitions: "true", tab: "runs" }, "definitions"],
    ["one definition file", { file: "release.ts", run: "r1" }, "definitions"],
    ["an unknown tab", { tab: "studio" }, "library"],
  ] as const)("opens %s on the right view", (_, raw, view) => {
    expect(workflowsView(readWorkflowsSearch(raw))).toBe(view);
  });

  it("keeps a pane link's tab index, which a tab name never takes the place of", () => {
    const search = readWorkflowsSearch({ run: "r1", pane: [issue, transcript], tab: "0" });
    expect(search).toEqual({ run: "r1", pane: [issue, transcript], tab: 0 });
    expect(workflowPaneState(search)).toEqual({ pane: [issue, transcript], tab: 0 });
    expect(workflowPaneState(readWorkflowsSearch({ tab: "runs" }))).toEqual({});
    expect(readWorkflowsSearch({ run: "r1", tab: "runs" })).toEqual({ run: "r1" });
  });

  it("reads the scope and New workflow, and drops what it cannot read", () => {
    expect(
      readWorkflowsSearch({ env: "laptop", project: "p1", create: "true", definitions: 1 }),
    ).toEqual({ env: "laptop", project: "p1", create: true });
    expect(readWorkflowsSearch({ env: "", project: 3, create: false })).toEqual({});
  });

  it("moves between tabs with only the server and project", () => {
    const search = readWorkflowsSearch({
      env: "laptop",
      project: "p1",
      run: "r1",
      pane: [issue],
      create: true,
    });
    expect(workflowsTabSearch(search, "library")).toEqual({ env: "laptop", project: "p1" });
    expect(workflowsTabSearch(search, "runs")).toEqual({
      tab: "runs",
      env: "laptop",
      project: "p1",
    });
  });
});

describe("old Studio addresses", () => {
  it.each([
    [{}, true],
    [{ choose: true, env: "laptop", project: "p1" }, true],
    [{ env: "laptop", project: "p1" }, false],
    [{ env: "laptop", project: "p1", workflow: "w1", run: "r1" }, false],
    [{ workflow: "w1" }, false],
  ])("%j leads to the library: %s", (search, library) => {
    expect(studioLeadsToLibrary(search)).toBe(library);
  });
});
