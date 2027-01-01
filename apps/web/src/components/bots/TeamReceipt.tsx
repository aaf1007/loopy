import { teamJobActive, type TeamJob, type Teammate } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import { ChevronDownIcon, GitBranchIcon, LockKeyholeIcon, MessagesSquareIcon } from "lucide-react";
import { useState } from "react";
import { BotAvatar } from "./BotAvatar";
import { ResearchReceipt } from "./ResearchReceipt";
import { TeamWorkPerson } from "./TeamWorkPerson";

export function TeamReceipt({
  job,
  members,
  selected,
  chat,
  stop,
  pending,
  retry,
}: {
  job: TeamJob;
  members: readonly Teammate[] | undefined;
  selected: string | null;
  chat: (memberId: string) => void;
  stop: (memberId?: string) => void;
  pending: boolean;
  retry: (memberId?: string) => void;
}) {
  const gt = useGT();
  const { plan, request, phase } = job;
  const [expanded, setExpanded] = useState<boolean>();
  const [scope, setScope] = useState(false);
  const locale = useLocale();
  if (request.research)
    return <ResearchReceipt job={job} stop={stop} pending={pending} retry={retry} />;
  const roster = plan.members.map((member) => ({
    member,
    avatar:
      members?.find((m) => m.id === member.id && m.membership.leadId === request.lead.id) ??
      ("Sunny" as const),
    brief: request.briefs.find((b) => b.member.id === member.id)?.text ?? "",
    step: job.steps.find((s) => s.memberId === member.id),
  }));
  const names = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    roster.map((r) => r.member.name),
  );
  const count = roster.length;
  const label = gt("{count, plural, one {{count} teammate} other {{count} teammates}}", { count });
  const active = teamJobActive(job);
  const done = phase === "completed";
  const heading = {
    running: label,
    reviewing: gt("Checking results"),
    completed: gt("Finished"),
    stopped: gt("Stopped"),
    interrupted: gt("Interrupted"),
    partial: gt("Partial results"),
    failed: gt("Failed"),
  }[phase];
  const status = {
    queued: gt("Queued"),
    running: gt("Working"),
    completed: gt("Finished"),
    stopped: gt("Stopped"),
    failed: gt("Failed"),
  };
  const folded = done && !(expanded ?? selected);
  return (
    <div data-team-exchange="" className="flex min-w-0 flex-col items-start gap-1.25 wrap-anywhere">
      <div data-chat-text="" className="ms-auto mb-2">
        <p className="chat-markdown">{gt("Ask {names} to work on this.", { names })}</p>
      </div>
      <div data-chat-reply="">
        <p className="chat-markdown">
          {gt("I’ll give {names} just the briefs you reviewed, then bring the results here.", {
            names,
          })}
        </p>
      </div>
      {folded ? (
        <div
          data-team-work="finished"
          data-messenger="work"
          className="flex min-w-0 flex-wrap items-center gap-2 text-xs"
        >
          <button
            type="button"
            className="team-work-fold"
            aria-expanded={false}
            onClick={() => setExpanded(true)}
          >
            <span className="flex -space-x-0.5">
              {roster.map(({ member, avatar }) => (
                <BotAvatar key={member.id} avatar={avatar} size={17} />
              ))}
            </span>
            {gt(
              "{count, plural, one {{count} teammate finished} other {{count} teammates finished}}",
              { count },
            )}
            <ChevronDownIcon size={13} />
          </button>
          <button
            type="button"
            className="team-work-fold"
            onClick={() =>
              count === 1 && roster[0] ? chat(roster[0].member.id) : setExpanded(true)
            }
          >
            <MessagesSquareIcon size={14} />
            {count === 1 ? gt("Side chat") : gt("Side chats")}
          </button>
        </div>
      ) : (
        <div
          className="team-work"
          data-team-work="expanded"
          data-messenger="work"
          role="group"
          aria-label={label}
        >
          <div className="flex min-h-8 items-center gap-2 pe-1 pb-0.75 ps-2 font-medium team-work-heading">
            <GitBranchIcon size={14} />
            <span className="flex-1">{heading}</span>
            {done ? (
              <button type="button" aria-expanded onClick={() => setExpanded(false)}>
                {gt("Collapse")}
              </button>
            ) : active ? (
              <button type="button" disabled={pending} onClick={() => stop()}>
                {phase === "reviewing"
                  ? gt("Stop check")
                  : count === 1
                    ? gt("Stop")
                    : gt("Stop all")}
              </button>
            ) : (
              <button type="button" disabled={pending} onClick={() => retry()}>
                {gt("Review request")}
              </button>
            )}
          </div>

          {roster.map(({ member, avatar, brief, step }) => {
            if (!step) return null;
            const running = step.phase === "running" || step.phase === "queued";
            const toggle = () => chat(member.id);
            return (
              <TeamWorkPerson
                key={member.id}
                avatar={avatar}
                name={member.name}
                state={step.phase}
                status={status[step.phase]}
                task={brief}
                pending={pending}
                open={toggle}
                chat={{ selected: selected === member.id, toggle }}
                {...(!active &&
                  (step.phase === "stopped" || step.phase === "failed") && {
                    restart: () => retry(member.id),
                  })}
                stop={active && running ? () => stop(member.id) : undefined}
              />
            );
          })}
          <div className="mx-1.75 mt-1.25 flex items-center justify-between border-t border-(--chat-line) pt-1.25 team-work-footer text-(--chat-faint)">
            <button
              type="button"
              className="team-work-scope"
              aria-expanded={scope}
              onClick={() => setScope(!scope)}
            >
              <LockKeyholeIcon size={13} />
              {gt("What’s shared?")}
            </button>
            {gt("Assigned by you")}
          </div>
          {scope && (
            <div className="mx-2 space-y-2 py-2 text-xs leading-relaxed wrap-anywhere">
              <p>
                {request.model.model} · {plan.host}
              </p>
              {roster.map(({ member, brief }) => (
                <div key={member.id}>
                  <strong>
                    {member.name} · {member.role}
                  </strong>
                  <p className="whitespace-pre-wrap">{brief}</p>
                  {member.file && (
                    <p>
                      {plan.projectTitle} · {plan.sourceRevision?.slice(0, 9)} · {member.file}
                    </p>
                  )}
                </div>
              ))}
              <p>{gt("No file edits, sends or publishing.")}</p>
            </div>
          )}
        </div>
      )}
      {job.review && (
        <div data-chat-reply="">
          {job.replyDraft?.mail && job.replyDraft.mail.state !== "review" && (
            <p className="messenger-note mb-1">{gt("Team summary before approval")}</p>
          )}
          <p className="chat-markdown whitespace-pre-wrap">{job.review}</p>
        </div>
      )}
      {!active &&
        !folded &&
        (!job.review || expanded === true) &&
        roster.map(
          ({ member, step }) =>
            step?.result && (
              <div key={member.id} data-chat-reply="">
                <p className="messenger-note">{member.name}</p>
                <p className="chat-markdown whitespace-pre-wrap">{step.result}</p>
              </div>
            ),
        )}
    </div>
  );
}
