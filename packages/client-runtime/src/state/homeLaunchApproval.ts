import type {
  BotDirectory,
  BotSelection,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { isExplicitRelativePath, isHostPath } from "@t3tools/shared/path";
import type { EnvironmentProject } from "./models.ts";
import type { ThreadPendingApproval } from "./threadRequests.ts";

const launchPrefix = "bot-home-launch:";

export type LaunchSource = {
  readonly id: ThreadId | null;
  readonly projectId?: ProjectId | undefined;
  readonly bot?: (BotSelection & { readonly projectId?: ProjectId | null }) | undefined;
};

export function launchSourceBot(source: LaunchSource | null | undefined) {
  if (!source?.bot) return;
  const bot = source.bot;
  if (bot.home || (source.id !== null && source.projectId && source.projectId === bot.projectId))
    return bot;
}

export function activeLaunchBot(
  directory: BotDirectory | null | undefined,
  source: BotSelection | undefined,
  threadId: ThreadId | null,
) {
  if (!source || !directory) return null;
  const bot = source.leadId
    ? directory.teammates?.find(
        (member) => member.id === source.id && member.membership.leadId === source.leadId,
      )
    : directory.bots.find((row) => row.id === source.id);
  return bot?.enabled && (!source.home || bot.homeThreadId === threadId) ? bot : null;
}

export function homeLaunchPrompt(approval: ThreadPendingApproval, botChat: boolean) {
  const { options } = approval;
  if (
    !botChat ||
    approval.requestKind !== "permission" ||
    !approval.requestId.startsWith(launchPrefix) ||
    approval.requestId.length === launchPrefix.length ||
    approval.responseCapability !== "live" ||
    approval.appName ||
    approval.reason ||
    approval.fullAccessOverride ||
    approval.supportsFeedback ||
    options?.length !== 2 ||
    options[0]?.decision !== "accept" ||
    options[1]?.decision !== "decline" ||
    options.some((option) => option.warning)
  ) {
    return undefined;
  }
  return approval.detail;
}

export function homeLaunchSections(
  prompt: string,
  projects: ReadonlyArray<Pick<EnvironmentProject, "environmentId" | "title" | "workspaceRoot">>,
  environmentId: EnvironmentId,
) {
  // The host sends one prompt. Match the complete destination against this host and leave
  // the optional branch, title, message and attachments together as literal proposal text.
  const [question, limits, workspace, ...rest] = prompt.split("\n\n");
  const project = projects.find(
    (p) =>
      p.environmentId === environmentId &&
      question === `Start a thread in ${p.title} (${p.workspaceRoot})?`,
  );
  if (
    !project ||
    !limits ||
    !/^Access: [a-z][a-z -]*\. (?:Provider: \S.*\. )?Model: \S.*\.$/.test(limits) ||
    !workspace ||
    /[\r\n]/.test(workspace) ||
    (workspace !== "Project root" &&
      !/^New worktree from \S+$/.test(workspace) &&
      !isHostPath(workspace) &&
      !isExplicitRelativePath(workspace))
  )
    return null;
  const proposal = rest.join("\n\n");
  return proposal.trim() ? { project, limits, workspace, proposal } : null;
}
