import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { repeatedProjectTitles } from "../../lib/repeatedProjectTitles";
import { makeThreadShellFixture } from "../../test-fixtures";
import { agentProjectChats, type AgentHistory } from "./agentProjectChats";

const environmentId = EnvironmentId.make("mac");
const elsewhere = EnvironmentId.make("office");
const projectId = ProjectId.make("cue");
const project = {
  environmentId,
  id: projectId,
  title: "Cue",
  workspaceRoot: "/cue",
  archivedAt: null,
};
const second = { ...project, id: ProjectId.make("second"), workspaceRoot: "/another/cue" };
const bot = { id: "bolt", home: false, projectId, revision: 1 };
const thread = makeThreadShellFixture({ environmentId, projectId, bot, title: "Export" });
const draft = {
  kind: "draft",
  key: "draft:one",
  draftKey: "one",
  title: "Filters",
  environmentId,
  projectId: second.id,
  projectTitle: undefined,
  projectCwd: undefined,
  createdAt: "2026-02-01T00:00:00Z",
  draft: { text: "Filters", attachments: [], bot },
} satisfies AgentHistory["pendingTasks"][number];

it("keeps distinct projects with the same name and orders chats and drafts together", () => {
  const history = {
    projects: [
      project,
      second,
      { ...project, environmentId: elsewhere },
      { ...project, id: ProjectId.make("scratch"), isScratch: true as const },
      { ...project, id: ProjectId.make("home"), workspaceRoot: "/home" },
    ],
    threads: [
      thread,
      {
        ...thread,
        id: ThreadId.make("extra"),
        projectId: second.id,
        title: "Undo",
        updatedAt: "2026-03-01T00:00:00Z",
      },
    ],
    pendingTasks: [
      draft,
      { ...draft, environmentId: elsewhere },
      { ...draft, draft: { ...draft.draft, bot: { ...bot, leadId: "other" } } },
    ],
  };
  const result = agentProjectChats(history, environmentId, bot.id, "/home");
  expect(result.projects).toEqual([project, second]);
  expect(repeatedProjectTitles(result.projects)).toEqual(new Set(["Cue"]));
  expect(repeatedProjectTitles([project, { title: "Snoodle" }])).toEqual(new Set());
  expect(result.chats.map((c) => [c.title, c.project.id])).toEqual([
    ["Undo", second.id],
    ["Filters", second.id],
    ["Export", project.id],
  ]);
});

it.each([
  { environmentId: elsewhere },
  { projectId: ProjectId.make("deleted") },
  { bot: { ...bot, id: "scout" } },
  { bot: { ...bot, leadId: "loopy" } },
  { bot: { ...bot, home: true } },
  { archivedAt: "2026-02-01T00:00:00Z" },
  {
    lineage: {
      ...thread.lineage,
      relationshipToParent: "subagent" as const,
      parentThreadId: thread.id,
    },
  },
])("keeps private and unrelated conversations out of the list %j", (override) => {
  const history = { projects: [project], threads: [{ ...thread, ...override }], pendingTasks: [] };
  expect(agentProjectChats(history, environmentId, bot.id, null).chats).toEqual([]);
});
