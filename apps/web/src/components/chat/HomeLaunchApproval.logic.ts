import type { EnvironmentId } from "@t3tools/contracts";
import type { PendingApproval } from "../../session-logic";
import type { Project } from "../../types";

export function homeLaunchPrompt(approval: PendingApproval, botHome: boolean) {
  const { options } = approval;
  if (
    !botHome ||
    approval.requestKind !== "permission" ||
    !approval.requestId.startsWith("bot-home-launch:") ||
    approval.responseCapability !== "live" ||
    approval.appName ||
    approval.reason ||
    approval.fullAccessOverride ||
    approval.supportsFeedback ||
    options?.length !== 2 ||
    options[0]?.decision !== "accept" ||
    options[1]?.decision !== "decline"
  ) {
    return undefined;
  }
  return approval.detail;
}

export function homeLaunchSections(
  prompt: string,
  projects: ReadonlyArray<Pick<Project, "environmentId" | "title" | "workspaceRoot">>,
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
  if (!project || !limits?.startsWith("Access: ") || !workspace || !rest.length) return null;
  return { project, limits, workspace, proposal: rest.join("\n\n") };
}
