import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { BotSelection, EnvironmentId, ProjectId } from "@t3tools/contracts";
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

type Chat = { key: string; title: string; project: Project; at: string } & (
  | { thread: EnvironmentThreadShell; task?: never }
  | { task: PendingNewTask; thread?: never }
);

export function agentProjectChats(
  history: AgentHistory,
  environmentId: EnvironmentId,
  agentId: string,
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
  const owns = (bot: BotSelection | undefined) => bot?.id === agentId && !bot.home && !bot.leadId;
  const chats: Chat[] = [];
  for (const thread of history.threads) {
    if (
      thread.environmentId !== environmentId ||
      !owns(thread.bot) ||
      thread.archivedAt ||
      thread.lineage.sideChat ||
      thread.lineage.relationshipToParent === "subagent" ||
      thread.delegatedFrom
    )
      continue;
    const project = projects.get(thread.projectId);
    if (project)
      chats.push({
        key: `thread:${thread.id}`,
        title: thread.title,
        project,
        at: thread.updatedAt,
        thread,
      });
  }
  for (const task of history.pendingTasks) {
    if (
      task.environmentId !== environmentId ||
      !owns(task.kind === "draft" ? task.draft.bot : task.creation.bot)
    )
      continue;
    const project = projects.get(task.projectId);
    if (project)
      chats.push({ key: task.key, title: task.title, project, at: task.createdAt, task });
  }
  chats.sort((a, b) => b.at.localeCompare(a.at));
  return { chats, projects: Array.from(projects.values()) };
}
