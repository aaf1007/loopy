import {
  isCodingAgent,
  type BotDirectory,
  type BotSummary,
  type EnvironmentId,
  type TeamJob,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CornerUpRightIcon } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { useEnvironment } from "~/state/environments";
import { BotAvatar } from "./BotAvatar";
import { startCodingProject } from "./botPanel";
import { activeTeam } from "./chatDock";
import { CodingRequest } from "./CodingRequest";
import { TeamReplyDraft } from "./TeamReplyDraft";
import { useCanRepair } from "./useProjectRepairs";

type Lead = {
  environmentId: EnvironmentId;
  lead: BotSummary;
  directory: BotDirectory;
  ask: (() => void) | undefined;
};

export function TeamFollowUps({
  environmentId,
  job,
  lead,
  directory,
  latest,
  ask,
}: Lead & { job: TeamJob; latest: boolean }) {
  const coding = job.plan.members.find((member) => member.kind === "coding");
  const actions = latest && (
    <LeadActions
      environmentId={environmentId}
      lead={lead}
      directory={directory}
      ask={job.replyDraft ? undefined : ask}
      initial={{
        projectId: job.request.projectId,
        task: job.request.briefs.find((brief) => brief.member.id === coding?.id)?.text ?? "",
      }}
    />
  );
  return (
    <div className="team-calls" data-messenger="work">
      {!job.replyDraft && actions}
      <TeamReplyDraft environmentId={environmentId} job={job} lead={lead} />
      {job.replyDraft && actions}
    </div>
  );
}

export function LeadActions({
  environmentId,
  lead,
  directory,
  ask,
  initial,
  reviewInInbox,
  hasReceipt,
}: Lead & {
  hasReceipt?: boolean;
  reviewInInbox?: ComponentProps<typeof CodingRequest>["reviewInInbox"];
  initial?: ComponentProps<typeof CodingRequest>["initial"];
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
  const showHandoff = projects && (canRepair || !agents.length);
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
      {agents.length ? gt("Ask a coding agent") : gt("Create a coding agent")}
    </button>
  );
  return (
    <>
      {ask && members.length > 0 && (
        <button type="button" className="team-pill" onClick={ask}>
          <span className="flex -space-x-0.5">
            {members.slice(0, 3).map((member) => (
              <BotAvatar key={member.id} avatar={member} size={16} />
            ))}
          </span>
          {gt("Ask the team")}
        </button>
      )}
      {!hasReceipt && handoff}
      {request && showHandoff && agents.length > 0 && (
        <CodingRequest
          environmentId={environmentId}
          lead={lead}
          agents={agents}
          close={() => open(false)}
          reviewInInbox={reviewInInbox}
          {...(initial && { initial })}
        />
      )}
    </>
  );
}
