import { useAtomValue } from "@effect/atom-react";
import type { BotHandoff, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  GitBranchIcon,
  LockKeyholeIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useProject } from "~/state/entities";
import { environmentThreadDetails } from "~/state/threads";
import { BotAvatar, BotBadge } from "./BotAvatar";

type Props = { parent: ScopedThreadRef; brief: BotHandoff; time: string };

export function SessionDivider(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div
      data-messenger="work"
      data-chat-session=""
      className={open ? "w-full pt-1.5" : "w-full pt-1.5 pb-5.25"}
    >
      <div className="flex items-center gap-2.25 before:h-px before:flex-1 before:bg-(--chat-line) after:h-px after:flex-1 after:bg-(--chat-line)">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex min-h-7.75 cursor-pointer items-center justify-center gap-1.5 px-2 py-1.25 text-xs text-(--chat-sub) hover:bg-(--chat-soft) hover:text-(--chat-ink) aria-expanded:bg-(--chat-soft) aria-expanded:text-(--chat-ink)"
        >
          <RotateCcwIcon size={13} />
          {props.brief.method === "automatic"
            ? gt("Fresh session · Automatic")
            : gt("Fresh session · Manual")}
          <ChevronDownIcon size={13} className={open ? "rotate-180" : undefined} />
        </button>
      </div>
      <div id={id} hidden={!open}>
        {open && <SessionDetails {...props} />}
      </div>
    </div>
  );
}

function detail(label: ReactNode, value: string | undefined, key?: string) {
  return value ? (
    <div key={key}>
      <dt>{label}</dt>
      <dd dir="auto">{value}</dd>
    </div>
  ) : null;
}

function SessionDetails({ parent, brief, time }: Props) {
  const gt = useGT();
  const project = useProject({ environmentId: parent.environmentId, projectId: brief.projectId });
  const tasks = useAtomValue(
    environmentThreadDetails.threadAtom(parent),
    (thread) => thread?.projection.subagents,
  );
  const next = {
    check: gt("Check the assignments together before reporting back."),
    review: gt("Leave the changes ready for review."),
    paused: gt("Wait for the stopped work to be resumed."),
    wait: gt("Wait for the next request."),
  };
  return (
    <div className="session-brief">
      <div className="session-scope flex items-center gap-1.5 text-(--chat-sub)">
        <GitBranchIcon size={14} />
        <span className="flex-1 truncate">
          {[project?.title, brief.branch].filter(Boolean).join(" · ")}
        </span>
        <span className="text-(--chat-faint)">{time}</span>
      </div>
      <p className="my-2.25 font-medium" dir="auto">
        {brief.goal}
      </p>
      <dl>
        {detail(gt("Request"), brief.request)}
        {detail(gt("Shared"), brief.shared)}
        {brief.jobs.map((job) => {
          const member = tasks?.find(
            (item) => item.id === job.id && item.botAssignment?.lead.id === brief.leadId,
          )?.botAssignment?.member;
          const label = (
            <>
              {member ? (
                <BotBadge environmentId={parent.environmentId} id={member.id} size={16} />
              ) : (
                <BotAvatar avatar="Sunny" size={16} />
              )}
              {job.name ?? gt("Subagent")}
            </>
          );
          const status =
            job.state === "finished"
              ? gt("Finished · {task}", { task: job.title })
              : job.state === "stopped"
                ? gt("Paused · {task}", { task: job.title })
                : gt("Was working on “{task}”", { task: job.title });
          return detail(label, status, job.id);
        })}
        {detail(gt("Files"), brief.files.join(" · "))}
        {detail(gt("Result"), brief.result)}
        {brief.testReport &&
          detail(
            gt("Tests"),
            [brief.testReport.runner, gt("{count} passed", { count: brief.testReport.tests })].join(
              " · ",
            ),
          )}
        {detail(
          <>
            <ArrowRightIcon size={15} />
            {gt("Next")}
          </>,
          next[brief.next],
        )}
      </dl>
      <div className="mt-2.75 flex items-center gap-1.5 border-t border-(--chat-line) pt-2.5 session-privacy text-(--chat-faint)">
        <LockKeyholeIcon size={13} />
        {gt("Drafts and unshared side messages stayed private.")}
      </div>
    </div>
  );
}
