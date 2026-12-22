import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  ProjectId,
  type ProjectScript,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ProjectSettings } from "../orchestration-v2/ProjectStore.ts";
import { environmentEdit, projectEdit, showEdit } from "./agentSettingsEdit.ts";

const project: ProjectSettings = {
  title: "Project",
  workspaceRoot: "/work/project",
  defaultModelSelection: null,
  defaultThreadEnvMode: null,
  autoPull: false,
  faviconPath: null,
  projectIcon: null,
  scripts: [],
  trackedFolders: [],
  pinnedAt: null,
  archivedAt: null,
};
const show = (before: Partial<ProjectSettings>, after: Partial<ProjectSettings>) => {
  const edit = projectEdit(
    ProjectId.make("project"),
    { ...project, ...before },
    { ...project, ...after },
  );
  return edit === null ? [] : showEdit(edit);
};
const script = (id: string, name: string, command = "run"): ProjectScript => ({
  id,
  name,
  command,
  icon: "play",
  runOnWorktreeCreate: false,
});

describe("showEdit", () => {
  it("says which actions changed out of sight, and leaves alone those that didn't", () => {
    const [field] = show(
      { scripts: [script("a", "Test"), script("b", "Deploy", "OLD"), script("c", "Lint")] },
      { scripts: [script("a", "Test"), script("d", "Deploy", "NEW"), script("c", "Check")] },
    );
    expect(field).toEqual({
      field: "scripts",
      before: { type: "list", items: ["Test", "Deploy", "Lint"], total: 3 },
      after: { type: "list", items: ["Test", "Deploy", "Check"], total: 3 },
      hiddenChange: true,
      editedItems: ["Deploy"],
    });
  });

  it("keeps the changed names of a long list among those it sends", () => {
    const folders = Array.from({ length: 40 }, (_, index) => ({
      path: `/work/${index}`,
      name: `${index}`,
    }));
    const [field] = show(
      { trackedFolders: folders },
      { trackedFolders: [...folders, { path: "/work/new", name: "new" }] },
    );
    expect(field?.after).toMatchObject({ type: "list", total: 41 });
    expect(field?.after).toHaveProperty("items.length", 20);
    expect(field?.after).toHaveProperty("items.0", "/work/new");
  });

  it("flags a change whose two sides look the same", () => {
    const model = (value: string): ModelSelection => ({
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5",
      options: [{ id: "reasoningEffort", value }],
    });
    const long = "/work/".padEnd(400, "a");
    expect(
      show(
        { defaultModelSelection: model("low"), workspaceRoot: `${long}b` },
        { defaultModelSelection: model("high"), workspaceRoot: `${long}c` },
      ).map(({ field, hiddenChange }) => [field, hiddenChange]),
    ).toEqual([
      ["workspaceRoot", true],
      ["defaultModelSelection", true],
    ]);

    const style = DEFAULT_SERVER_SETTINGS.sourceControlWritingStyle;
    const edit = environmentEdit(
      {
        ...DEFAULT_SERVER_SETTINGS,
        sourceControlWritingStyle: { ...style, customInstructions: "aaa" },
      },
      {
        ...DEFAULT_SERVER_SETTINGS,
        sourceControlWritingStyle: { ...style, customInstructions: "bbb" },
      },
    );
    expect(edit && showEdit(edit)).toEqual([
      {
        field: "sourceControlWritingStyle.customInstructions",
        before: { type: "hidden-text", characters: 3 },
        after: { type: "hidden-text", characters: 3 },
        hiddenChange: true,
      },
    ]);
  });
});
