import { summarizeSubagentStatuses } from "@t3tools/client-runtime/state/subagent-display";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  AuthOrchestrationOperateScope,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  GitBranchIcon,
  LockKeyholeIcon,
  MessageCircleIcon,
  MessagesSquareIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { use, useState } from "react";
import { SideThreadsOpenContext } from "~/hooks/useSideThreadTrigger";
import { SideDirectory } from "./SideDirectory";
import {
  assignmentTarget,
  useSideAccess,
  useChatPanel,
  useOpenAssignment,
  closeChatPanel,
} from "./chatDock";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "../ui/toast";
import { BotAvatar } from "./BotAvatar";
import { useBots } from "./useBots";

export function TeamWork({
  agents,
  parentRef,
  open,
}: {
  agents: readonly OrchestrationV2Subagent[];
  parentRef: ScopedThreadRef;
  open: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = parentRef;
  const { data, manage } = useBots(environmentId, true);
  const sideAccess = useSideAccess(environmentId);
  const [listing, setListing] = useState(false);
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn);
  const canStop = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOpen = use(SideThreadsOpenContext);
  const [pending, setPending] = useState(false);
  const [scope, setScope] = useState(false);
  const [expanded, setExpanded] = useState<boolean>();
  const active = agents.filter((agent) => isActiveSubagentStatus(agent.status));
  const done = agents.every((agent) => agent.status === "completed");
  const label = gt("{count, plural, one {{count} subagent} other {{count} subagents}}", {
    count: agents.length,
  });
  const participants = agents.map((agent) => {
    const assignment = agent.botAssignment;
    const member = assignment?.member;
    const face = data?.teammates?.find(
      (item) => item.id === member?.id && item.membership.leadId === assignment?.lead.id,
    );
    return {
      agent,
      avatar: face ?? "Sunny",
      name: member?.name ?? gt("Subagent"),
      child: canOpen ? agent.childThreadId : null,
      task: agent.title || agent.prompt,
    };
  });
  const panel = useChatPanel(parentRef);
  const selected = panel?.kind === "side" ? panel.target.taskId : null;
  const chat = useOpenAssignment(parentRef);
  async function stop(tasks: readonly OrchestrationV2Subagent[]) {
    if (!canStop || pending) return;
    setPending(true);
    const results = await Promise.all(
      tasks.map((agent) =>
        interrupt({
          environmentId,
          input: { threadId: agent.threadId, subagentId: agent.id },
        }),
      ),
    );
    setPending(false);
    if (results.some((result) => result._tag === "Failure"))
      toastManager.add({ type: "error", title: gt("Could not stop subagent") });
  }

  const following = agents.some((agent) => agent.id === selected);
  if (done && !(expanded ?? following)) {
    const canList =
      canOpen && manage && sideAccess && agents.every((agent) => !!assignmentTarget(agent));
    return (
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
            {participants.map(({ agent, avatar }) => (
              <BotAvatar key={agent.id} avatar={avatar} size={17} />
            ))}
          </span>
          {gt(
            "{count, plural, one {{count} subagent finished} other {{count} subagents finished}}",
            { count: agents.length },
          )}
          <ChevronDownIcon size={13} />
        </button>
        {canOpen && (
          <button
            type="button"
            className="team-work-fold"
            onClick={() =>
              participants.length === 1 && participants[0]?.child
                ? chat(participants[0].agent)
                : canList
                  ? setListing(true)
                  : setExpanded(true)
            }
          >
            <MessagesSquareIcon size={14} />
            {participants.length === 1 ? gt("Side chat") : gt("Side chats")}
          </button>
        )}
        {listing && canList && (
          <SideDirectory
            parent={parentRef}
            group={agents.map((agent) => agent.id)}
            close={() => setListing(false)}
          />
        )}
      </div>
    );
  }
  return (
    <div
      data-team-work="expanded"
      data-messenger="work"
      className="team-work"
      role="group"
      aria-label={label}
    >
      <div className="flex min-h-8 items-center gap-2 pe-1 pb-0.75 ps-2 font-medium team-work-heading">
        <GitBranchIcon size={14} />
        <span className="flex-1">{done ? gt("Finished") : label}</span>
        {done ? (
          <button type="button" aria-expanded onClick={() => setExpanded(false)}>
            {gt("Collapse")}
          </button>
        ) : (
          canStop &&
          active.length > 1 && (
            <button type="button" disabled={pending} onClick={() => void stop(active)}>
              {gt("Stop all")}
            </button>
          )
        )}
      </div>
      {participants.map(({ agent, name, avatar, child, task }) => {
        const running = isActiveSubagentStatus(agent.status);
        const finished = agent.status === "completed";
        const status = summarizeSubagentStatuses([agent.status], m);
        return (
          <div key={agent.id} className="flex items-center gap-1 pe-1.25">
            <button
              type="button"
              className="team-work-detail"
              disabled={!child}
              onClick={() => child && open(child)}
              aria-label={`${name} · ${task} · ${status}`}
            >
              <span className="relative grid size-8 shrink-0 place-items-center">
                <BotAvatar avatar={avatar} size={27} />
                <span className="team-work-signal" data-state={agent.status}>
                  {finished ? (
                    <CheckIcon size={9} strokeWidth={3} />
                  ) : (
                    !running && <XIcon size={9} />
                  )}
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate team-work-name">{name}</span>
                <span className="mt-0.5 block truncate team-work-task text-(--chat-sub)">
                  {running || finished ? task : status}
                </span>
              </span>
            </button>
            {child && (
              <button
                type="button"
                className="team-work-chat"
                aria-pressed={selected === agent.id}
                onClick={() => (selected === agent.id ? closeChatPanel() : chat(agent))}
                aria-label={`${gt("Open side chat")} · ${name} · ${task}`}
              >
                <MessageCircleIcon size={15} />
                <span>{gt("Chat")}</span>
              </button>
            )}
            {canStop && running && (
              <button
                type="button"
                className="team-work-stop"
                disabled={pending}
                onClick={() => void stop([agent])}
                aria-label={`${gt("Stop")} · ${name} · ${task}`}
              >
                <SquareIcon size={12} strokeWidth={1.5} />
              </button>
            )}
          </div>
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
        {agents.every((agent) => agent.botAssignment?.automatic)
          ? gt("Automatic")
          : gt("Assigned by you")}
      </div>
      {scope && (
        <div className="mx-2 space-y-2 py-2 text-xs leading-relaxed wrap-anywhere">
          <p>
            {gt(
              "Each subagent gets its assignment, its own project notes and a separate working copy. The result returns here.",
            )}
          </p>
          {participants.map(({ agent, name }) => (
            <details key={agent.id}>
              <summary className="cursor-pointer text-(--chat-ink)">
                {name} · {agent.botAssignment?.sourceRevision.slice(0, 8)}
              </summary>
              <p className="mt-1 whitespace-pre-wrap">{agent.prompt}</p>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
