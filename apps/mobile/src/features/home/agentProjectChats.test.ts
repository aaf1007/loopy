import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { repeatedProjectTitles } from "../../lib/repeatedProjectTitles";
import { makeThreadShellFixture } from "../../test-fixtures";
import { agentProjectChats, projectHandoff, type AgentHistory } from "./agentProjectChats";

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
  const result = agentProjectChats(history, environmentId, "/home");
  expect(result.projects).toEqual([project, second]);
  expect(repeatedProjectTitles(result.projects)).toEqual(new Set(["Cue"]));
  expect(repeatedProjectTitles([project, { title: "Snoodle" }])).toEqual(new Set());
  expect(result.forAgent(bot.id).map((c) => [c.title, c.project.id])).toEqual([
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
  expect(agentProjectChats(history, environmentId, null).forAgent(bot.id)).toEqual([]);
});

it("collects distinct agents once and never counts a private Scout as a public Scout", () => {
  const scout = { ...bot, id: "scout" };
  const history = agentProjectChats(
    {
      projects: [project, second],
      threads: [
        thread,
        { ...thread, id: ThreadId.make("review"), bot: scout },
        { ...thread, id: ThreadId.make("private"), bot: { ...scout, leadId: "loopy" } },
        { ...thread, id: ThreadId.make("other"), bot: scout, environmentId: elsewhere },
      ],
      pendingTasks: [
        draft,
        {
          ...draft,
          key: "draft:private",
          draft: { ...draft.draft, bot: { ...scout, leadId: "bolt" } },
        },
      ],
    },
    environmentId,
    null,
  );
  expect(history.forAgent("scout").map((chat) => chat.thread?.id)).toEqual(["review"]);
  expect(history.forAgent("bolt")).toHaveLength(2);
  expect(history.forAgent("other")).toEqual([]);
});

it("previews only the last completed reply of this project lead, without a draft", () => {
  const runId = RunId.make("last");
  const latestRun = {
    runId,
    status: "completed",
    requestedAt: null,
    startedAt: thread.createdAt,
    completedAt: thread.updatedAt,
    assistantMessageId: null,
  } as const;
  const chat = { ...thread, latestRun, branch: "fix/export" };
  expect(projectHandoff(chat)).toEqual({
    threadId: thread.id,
    projectId,
    leadId: bot.id,
    sourceRunId: runId,
    branch: "fix/export",
  });
  for (const other of [
    { latestRun: null },
    { latestRun: { ...latestRun, status: "running" as const } },
    { bot: { ...bot, home: true } },
    { bot: { ...bot, leadId: "someone-else" } },
    { projectId: second.id },
    { hasPendingApprovals: true },
    { hasPendingUserInput: true },
    { archivedAt: thread.updatedAt },
  ])
    expect(projectHandoff({ ...chat, ...other })).toBeUndefined();
});
