import type { EnvironmentId } from "@t3tools/contracts";
import { isExplicitRelativePath, isHostPath } from "@t3tools/shared/path";
import type { EnvironmentProject } from "./models.ts";
import type { ThreadPendingApproval } from "./threadRequests.ts";

const launchPrefix = "bot-home-launch:";

export function homeLaunchPrompt(approval: ThreadPendingApproval, botHome: boolean) {
  const { options } = approval;
  if (
    !botHome ||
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
  // Home sends one prompt. Match the complete destination against this host and leave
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
