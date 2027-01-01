import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { BotSessionRequest, BotSelection, EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { PendingNewTask } from "../../state/pending-new-tasks-model";

type Project = Pick<
  EnvironmentProject,
  "environmentId" | "id" | "title" | "workspaceRoot" | "isScratch" | "archivedAt"
>;

export type AgentHistory = {
  readonly projects: readonly Project[];
  readonly threads: readonly EnvironmentThreadShell[];
  readonly pendingTasks: readonly PendingNewTask[];
};

export type AgentChat = { key: string; title: string; project: Project; at: string } & (
  | { thread: EnvironmentThreadShell; task?: never }
  | { task: PendingNewTask; thread?: never }
);

export function projectHandoff(thread: EnvironmentThreadShell): BotSessionRequest | undefined {
  const { bot, latestRun } = thread;
  if (
    !bot ||
    bot.home ||
    bot.leadId ||
    bot.projectId !== thread.projectId ||
    thread.botAssignment ||
    thread.lineage.sideChat ||
    thread.delegatedFrom ||
    thread.workflowRun ||
    thread.archivedAt ||
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    latestRun?.status !== "completed"
  )
    return;
  return {
    threadId: thread.id,
    projectId: thread.projectId,
    leadId: bot.id,
    sourceRunId: latestRun.runId,
    branch: thread.branch,
  };
}

export function agentProjectChats(
  history: AgentHistory,
  environmentId: EnvironmentId,
  scratchRoot: string | null | undefined,
) {
  const projects = new Map<ProjectId, Project>();
  for (const project of history.projects) {
    if (
      project.environmentId === environmentId &&
      !project.archivedAt &&
      !isScratchProject(project, scratchRoot)
    )
      projects.set(project.id, project);
  }
  const byAgent = new Map<string, AgentChat[]>();
  const visible = (bot: BotSelection | undefined): bot is BotSelection =>
    !!bot && !bot.home && !bot.leadId;
  function add(id: string, chat: AgentChat) {
    const chats = byAgent.get(id);
    if (chats) chats.push(chat);
    else byAgent.set(id, [chat]);
  }
  for (const thread of history.threads) {
    if (
      thread.environmentId !== environmentId ||
      !visible(thread.bot) ||
      thread.archivedAt ||
      thread.lineage.sideChat ||
      thread.lineage.relationshipToParent === "subagent" ||
      thread.delegatedFrom
    )
      continue;
    const project = projects.get(thread.projectId);
    if (project)
      add(thread.bot.id, {
        key: `thread:${thread.id}`,
        title: thread.title,
        project,
        at: thread.updatedAt,
        thread,
      });
  }
  for (const task of history.pendingTasks) {
    const bot = task.kind === "draft" ? task.draft.bot : task.creation.bot;
    if (task.environmentId !== environmentId || !visible(bot)) continue;
    const project = projects.get(task.projectId);
    if (project)
      add(bot.id, { key: task.key, title: task.title, project, at: task.createdAt, task });
  }
  for (const chats of byAgent.values()) chats.sort((a, b) => b.at.localeCompare(a.at));
  return {
    forAgent: (id: string): readonly AgentChat[] => byAgent.get(id) ?? [],
    projects: Array.from(projects.values()),
  };
}
