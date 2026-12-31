import { type ScopedThreadRef, type TeamItem, type TeamJob } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { activeTeam, closeChatPanel, showChatPanel, useChatPanel } from "./chatDock";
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
  return { projectId: job.request.projectId, briefs };
}

export function TeamRow({ thread, item }: { thread: ScopedThreadRef; item: TeamItem }) {
  const gt = useGT();
  const { environmentId } = thread;
  const panel = useChatPanel(thread);
  const { data, manage } = useBots(environmentId);
  const [again, setAgain] = useState<{ memberId?: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const submit = useAtomCommand(serverEnvironment.botsTeamAction, { reportFailure: false });
  const id = item.phase === "restricted" ? item.id : item.request.id;
  async function stop(memberId?: string) {
    if (pending) return;
    setPending(true);
    setFailed(false);
    const result = await submit({
      environmentId,
      input: { action: "stop", id, ...(memberId && { memberId }) },
    });
    setPending(false);
    setFailed(result._tag === "Failure");
  }
  const failure = failed && (
    <p role="alert" className="messenger-note">
      {gt("Could not stop subagent")}
    </p>
  );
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
        {failure}
      </div>
    );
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
      {failure}
      {again && lead && (
        <TeamRequestDialog
          parent={thread}
          lead={lead}
          home={item.request.threadId === null}
          draft={item.request.draft}
          members={activeTeam(data?.teammates, lead.id)}
          revisit={revisit(item, again.memberId)}
          projectId={item.request.projectId}
          projectName={item.plan.projectTitle ?? undefined}
          close={() => setAgain(null)}
        />
      )}
    </>
  );
}
