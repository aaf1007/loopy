import {
  isCodingAgent,
  type BotDirectory,
  type BotSummary,
  type EnvironmentId,
  type TeamJob,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CornerUpRightIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { BotAvatar } from "./BotAvatar";
import { startCodingProject } from "./botPanel";
import { activeTeam } from "./chatDock";
import { CodingRequest } from "./CodingRequest";
import { TeamReplyDraft } from "./TeamReplyDraft";
import { useCanRepair } from "./useProjectRepairs";

export function TeamFollowUps({
  environmentId,
  job,
  lead,
  directory,
  latest,
  ask,
}: {
  environmentId: EnvironmentId;
  job: TeamJob;
  lead: BotSummary;
  directory: BotDirectory;
  latest: boolean;
  ask: () => void;
}) {
  const gt = useGT();
  const canRepair = useCanRepair(environmentId);
  const projects =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botProjectChats;
  const [request, open] = useState(false);
  const members = activeTeam(directory.teammates, lead.id);
  const agents = directory.bots.filter(
    (bot) => bot.id !== lead.id && bot.enabled && isCodingAgent(bot),
  );
  const showHandoff = latest && projects && (canRepair || !agents.length);
  const handoff = showHandoff && (
    <button
      type="button"
      className="team-pill"
      onClick={() => {
        if (agents.length) open(true);
        else startCodingProject(environmentId, directory);
      }}
    >
      <CornerUpRightIcon size={14} />
      {agents.length ? gt("Ask a coding agent") : gt("Create coding agent")}
    </button>
  );
  const coding = job.plan.members.find((member) => member.kind === "coding");
  return (
    <div className="team-calls" data-messenger="work">
      {latest && !job.replyDraft && members.length > 0 && (
        <button type="button" className="team-pill" onClick={ask}>
          <span className="flex -space-x-0.5">
            {members.slice(0, 3).map((member) => (
              <BotAvatar key={member.id} avatar={member} size={16} />
            ))}
          </span>
          {gt("Ask the team")}
        </button>
      )}
      {!job.replyDraft && handoff}
      <TeamReplyDraft environmentId={environmentId} job={job} lead={lead} />
      {job.replyDraft && handoff}
      {request && showHandoff && agents.length > 0 && (
        <CodingRequest
          environmentId={environmentId}
          lead={lead}
          agents={agents}
          close={() => open(false)}
          initial={{
            projectId: job.request.projectId,
            task: job.request.briefs.find((brief) => brief.member.id === coding?.id)?.text ?? "",
          }}
        />
      )}
    </div>
  );
}
