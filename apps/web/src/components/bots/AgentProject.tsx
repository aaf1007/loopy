import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { BotMembership, BotSummary, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { openCommandPalette } from "~/commandPaletteBus";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { TargetProject, useTargetProject } from "./ProjectFields";

export function useAgentProject(environmentId: EnvironmentId, initialChoice?: ProjectId | null) {
  const target = useTargetProject(environmentId, null, initialChoice);
  const create = useNewThreadHandler();
  async function open({
    projectId,
    agent,
    shared,
    allowApps,
    chatName,
  }: {
    projectId: ProjectId;
    agent: Pick<BotSummary, "id" | "modelSelection"> & { membership?: BotMembership };
    shared?: boolean;
    allowApps?: boolean;
    chatName?: string;
  }) {
    return create(scopeProjectRef(environmentId, projectId), {
      bot: {
        id: agent.id,
        home: false,
        ...(agent.membership && { leadId: agent.membership.leadId }),
        ...(!allowApps && { connectorAccess: "none" }),
      },
      botModel: agent.modelSelection,
      ...(chatName?.trim() && { chatName: chatName.trim() }),
      branch: shared ? null : "HEAD",
      envMode: shared ? "local" : "worktree",
      startFromOrigin: false,
      worktreePath: null,
    }).catch(() => null);
  }
  return {
    ...target,
    selected: target.selected ?? (target.hasChoice ? undefined : target.projects[0]),
    open,
  };
}

export function AgentProject({ target }: { target: ReturnType<typeof useAgentProject> }) {
  const gt = useGT();
  if (!target.projects.length) {
    return (
      <button
        className="messenger-list-item"
        type="button"
        onClick={() => openCommandPalette({ open: "add-project" })}
      >
        <PlusIcon size={16} />
        {gt("Add project")}
      </button>
    );
  }
  return (
    <label className="messenger-field">
      {gt("Project")}
      <TargetProject {...target} messenger />
    </label>
  );
}
