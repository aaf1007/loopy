import { type ScopedThreadRef, type TeamItem, type TeamJob } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useStopTeam } from "./useTeamConversation";
import { activeTeam, closeChatPanel, showChatPanel, useChatPanel } from "./chatDock";
import { SharedQuote } from "./SharedReply";
import { TeamFollowUps } from "./TeamFollowUps";
import { TeamReceipt } from "./TeamReceipt";
import { TeamRequestDialog } from "./TeamRequestDialog";
import { useBots } from "./useBots";

function revisit(job: TeamJob, memberId?: string) {
  const briefs = job.request.briefs
    .filter((b) => !memberId || b.member.id === memberId)
    .map((brief) => {
      const file = job.plan.members.find((m) => m.id === brief.member.id)?.file;
      return file ? { ...brief, file } : brief;
    });
  return {
    projectId: job.request.projectId,
    briefs,
    ...(job.request.research && { research: job.request.research }),
  };
}

export function TeamRow({
  thread,
  item,
  latest,
}: {
  thread: ScopedThreadRef;
  item: TeamItem;
  latest: boolean;
}) {
  const gt = useGT();
  const { environmentId } = thread;
  const panel = useChatPanel(thread);
  const { data, manage } = useBots(environmentId);
  const [again, setAgain] = useState<{ memberId?: string } | null>(null);
  const { pending, stop } = useStopTeam(environmentId, item);
  if (item.phase === "restricted" || !manage)
    return (
      <div className="messenger-note">
        {item.phase === "restricted" && item.active ? (
          <>
            {gt("Worker details are hidden. You can still stop this worker.")}
            <button
              type="button"
              disabled={pending}
              className="messenger-solid ms-2"
              onClick={() => void stop()}
            >
              {gt("Stop all")}
            </button>
          </>
        ) : (
          gt("Result hidden. Bot or project access changed. Start a new request if needed.")
        )}
      </div>
    );
  const id = item.request.id;
  const leadId = item.request.lead.id;
  const selected = panel?.kind === "team-side" && panel.jobId === id ? panel.memberId : null;
  const lead = data?.bots.find((bot) => bot.id === leadId && bot.enabled);
  return (
    <>
      <TeamReceipt
        job={item}
        members={data?.teammates}
        selected={selected}
        pending={pending}
        stop={stop}
        retry={(memberId) => setAgain(memberId ? { memberId } : {})}
        chat={(memberId) =>
          selected === memberId
            ? closeChatPanel()
            : showChatPanel(thread, { kind: "team-side", leadId, jobId: id, memberId })
        }
      />

      {item.excerpts?.map((excerpt) => {
        const member = item.plan.members.find((m) => m.id === excerpt.memberId);
        return (
          member && (
            <div className="mt-1.25" key={JSON.stringify([member.id, excerpt.id])}>
              <SharedQuote
                environmentId={environmentId}
                memberId={member.id}
                name={member.name}
                edited={excerpt.edited}
                text={excerpt.text}
                onOpen={() =>
                  showChatPanel(thread, {
                    kind: "team-side",
                    leadId,
                    jobId: id,
                    memberId: member.id,
                  })
                }
              />
            </div>
          )
        );
      })}
      {lead &&
        data &&
        !item.request.research &&
        item.request.threadId === null &&
        (latest || item.replyDraft) &&
        (item.phase === "completed" || item.phase === "partial") && (
          <TeamFollowUps
            environmentId={environmentId}
            job={item}
            directory={data}
            latest={latest}
            lead={lead}
            ask={() => setAgain({})}
          />
        )}
      {again && lead && (
        <TeamRequestDialog
          parent={thread}
          lead={lead}
          home={item.request.threadId === null}
          draft={item.request.draft}
          members={activeTeam(data?.teammates, lead.id)}
          research={!!item.request.research}
          revisit={revisit(item, again.memberId)}
          projectId={item.request.projectId}
          projectName={item.plan.projectTitle ?? undefined}
          close={() => setAgain(null)}
        />
      )}
    </>
  );
}
