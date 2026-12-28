import { useCanRepair } from "../bots/useProjectRepairs";
import { useDailyCheckLabels, useCanWatch } from "../bots/useProjectWatch";
import {
  requestFix,
  requestRepair,
  requestWatch,
  requestMorning,
  useCanFix,
} from "../bots/usePrivateFix";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { leadWorkPriority, leadWorkStatus } from "@t3tools/client-runtime/state/threadLeads";
import { isWorkThread } from "@t3tools/client-runtime/state/work-groups";
import type {
  ScopedThreadRef,
  ThreadId,
  ThreadLead,
  OrchestrationV2Subagent,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, EllipsisIcon, NetworkIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { cn } from "~/lib/utils";
import { WorkerProvider } from "../bots/WorkerProvider";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  useHiddenThreadKeys,
  useQuietThreadProjection,
  useThreadShellsForProjectRefs,
} from "../../state/entities";
import { useLinkedThreadOpener } from "../../state/linkedThreadView";
import {
  leadDirectoryAtom,
  leadEditorAtom,
  threadLeads,
  useLeadLinkFamilies,
} from "../../state/threadLeads";
import { environmentThreadShells, threadFamilies } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ReturnLink } from "./BotWorkerNavigation";
import { needsWorkerAttention, workerStatus } from "./LeadWorkerStatus.logic";
import { LeadWorkers } from "./LeadWorkers";
import { useEnvironment } from "../../state/environments";
import { LeadStatus, LeadThreadIcon, LeadWorkerStatus } from "./LeadStatus";
import { threadRelationshipStatusLabel } from "./ThreadRelationshipIcon";
import { ThreadDetailsControl } from "./ThreadDetailsControl";

const attentionAtom = Atom.family((key: string) =>
  Atom.make((get) => {
    const { environmentId, threadId } = parseThreadKey(key);
    const lead = get(leadDirectoryAtom(environmentId))?.leads.find(
      (item) => item.threadId === threadId,
    );
    if (!lead) return false;
    if (lead.workers?.some((worker) => !worker.threadId)) return true;
    const workers = new Map(lead.workers?.map((worker) => [worker.threadId, worker]));
    const hidden = get(environmentThreadShells.hiddenThreadKeysAtom);
    return [lead.threadId, ...lead.linkedThreadIds].some((id) => {
      const ref = scopeThreadRef(environmentId, id);
      if (hidden.has(threadKey(ref))) return false;
      const thread = get(environmentThreadShells.quietThreadShellAtom(ref));
      const worker = workers.get(id);
      if (worker) return needsWorkerAttention(workerStatus(worker, thread));
      return (
        thread !== null &&
        thread.projectId === lead.projectId &&
        isWorkThread(thread) &&
        leadWorkPriority(leadWorkStatus(thread)) < 2
      );
    });
  }).pipe(Atom.withLabel("thread-leads:attention")),
);

interface LeadProps {
  readonly threadRef: ScopedThreadRef;
  readonly onOpenThread: (id: ThreadId) => void;
}

export function LeadControl({ threadRef, onOpenThread }: LeadProps) {
  const gt = useGT();
  const lead = useAtomValue(leadDirectoryAtom(threadRef.environmentId), (state) =>
    state?.leads.find(
      (item) =>
        item.threadId === threadRef.threadId ||
        item.workers?.some((worker) => worker.threadId === threadRef.threadId),
    ),
  );
  if (!lead) return null;
  if (lead.threadId !== threadRef.threadId)
    return <ReturnLink label={gt("Back to Lead")} onClick={() => onOpenThread(lead.threadId)} />;
  return (
    <div className="flex shrink-0 max-[32rem]:me-2 @max-[32rem]/chat-header:me-2">
      <LeadDetails
        key={threadKey(threadRef)}
        threadRef={threadRef}
        lead={lead}
        onOpenThread={onOpenThread}
      />
    </div>
  );
}

function LeadDetails({ threadRef, lead, onOpenThread }: LeadProps & { lead: ThreadLead }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);
  // Restoring the trigger after navigation would reactivate the original split pane.
  const followingLink = useRef(false);
  const closeForNavigation = () => {
    followingLink.current = true;
    setOpen(false);
  };
  const canWatch = useCanWatch(threadRef.environmentId);
  const daily = canWatch && lead.dailyCheck?.status;
  const dailyLabels = useDailyCheckLabels();
  const attention =
    useAtomValue(attentionAtom(threadKey(threadRef))) ||
    daily === "dailyReview" ||
    daily === "dailyAttention";
  const title = useAtomValue(
    environmentThreadShells.quietThreadShellAtom(threadRef),
    (thread) => thread?.title,
  );
  const label = lead.completed ? gt("Goal complete") : gt("Lead goal");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) followingLink.current = false;
        else setAssigning(false);
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={<Button variant="outline" size="xs" />}
        aria-label={
          attention ? gt("Lead needs attention") : gt("Lead", { $context: "project thread role" })
        }
      >
        {attention ? (
          <span aria-hidden className="size-1.5 rounded-full bg-warning" />
        ) : lead.completed ? (
          <CheckIcon aria-hidden />
        ) : (
          <NetworkIcon aria-hidden />
        )}
        {gt("Lead", { $context: "project thread role" })}
      </DialogTrigger>
      <DialogPopup
        variant="conversation"
        showCloseButton={false}
        finalFocus={() => !followingLink.current}
      >
        <DialogHeader>
          <DialogTitle aria-label={label}>
            <span className="block truncate">{title || label}</span>
          </DialogTitle>
          <DialogClose
            className="absolute end-2 top-2"
            aria-label={gt("Close Lead details")}
            render={<Button size="icon" variant="ghost" />}
          >
            <XIcon />
          </DialogClose>
          <DialogDescription className="wrap-anywhere">
            {label} · <span>{lead.goal}</span>
          </DialogDescription>
        </DialogHeader>
        {open && assigning && (
          <DialogPanel>
            <LeadWorkers lead={lead} threadRef={threadRef} back={() => setAssigning(false)} />
          </DialogPanel>
        )}
        {open && !assigning && (
          <DialogPanel>
            <LeadSources
              lead={lead}
              threadRef={threadRef}
              onOpenThread={(id) => {
                if (id === threadRef.threadId) setOpen(false);
                else {
                  closeForNavigation();
                  onOpenThread(id);
                }
              }}
              close={closeForNavigation}
            />
            <p className="mt-3 text-caption leading-snug text-muted-foreground">
              {gt("Each thread keeps its own history and access.")}
            </p>
            {daily && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setOpen(false);
                    requestWatch(threadRef);
                  }}
                >
                  {dailyLabels[daily]}
                </Button>
                <span className="text-xs">{gt("Changing this Lead ends its daily check.")}</span>
              </div>
            )}
            <LeadActions
              assign={() => setAssigning(true)}
              lead={lead}
              threadRef={threadRef}
              close={() => setOpen(false)}
            />
          </DialogPanel>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function LeadActions({
  assign,
  lead,
  threadRef,
  close,
}: {
  assign: () => void;
  lead: ThreadLead;
  threadRef: ScopedThreadRef;
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const writable = useAtomValue(threadLeads.write.permissionAtom(environmentId));
  const write = useAtomCommand(threadLeads.write, { reportFailure: false });
  const offerWatch = useCanWatch(environmentId);
  const offerRepair = useCanRepair(environmentId);
  const offerFix = useCanFix(environmentId);
  const offerWorkers =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.leadWorkers;
  const compactActions = useMediaQuery("max-sm") || (!!offerWorkers && !lead.completed);
  const attention = useAtomValue(attentionAtom(threadKey(threadRef)));
  const edit = () => {
    close();
    appAtomRegistry.set(leadEditorAtom, threadRef);
  };
  const [stopRevision, setStopRevision] = useState<number | null>(null);
  const stopping = stopRevision === lead.revision;
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!writable) return null;
  const change = async (type: "stop" | "complete" | "reopen") => {
    if (pending) return;
    setPending(true);
    setFailed(false);
    const result = await write({
      environmentId,
      input: {
        thread: threadRef,
        projectId: lead.projectId,
        expectedRevision: lead.revision,
        change: { type },
      },
    });
    setPending(false);
    setFailed(result._tag === "Failure");
  };
  return (
    <div className="pt-1">
      {failed ? (
        <p role="alert" className="mb-2 text-xs text-destructive">
          {gt("Could not update the Lead. Check the latest status and try again.")}
        </p>
      ) : null}
      {stopping ? (
        <>
          <p className="mb-2 text-sm">
            {gt(
              "Remove this goal and all links? Conversations, files and independent runs will stay in place.",
            )}
          </p>
          {offerFix && (
            <p className="mb-2 text-xs text-muted-foreground">
              {gt("Pending requests and the morning plan will need new approval.")}
            </p>
          )}
          <div className="flex justify-end gap-1">
            <Button
              size="xs"
              variant="ghost"
              disabled={pending}
              onClick={() => setStopRevision(null)}
            >
              {gt("Cancel")}
            </Button>
            <Button
              size="xs"
              variant="destructive"
              disabled={pending}
              onClick={() => void change("stop")}
            >
              {gt("Stop leading")}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          {offerWorkers && !lead.completed && (
            <Button
              size="pill"
              variant={attention ? "outline" : "inverse"}
              disabled={pending}
              onClick={assign}
            >
              {gt("Assign workers")}
            </Button>
          )}
          <Button
            size="pill"
            variant="outline"
            disabled={pending}
            onClick={() => setStopRevision(lead.revision)}
          >
            {gt("Stop leading")}
          </Button>
          {!compactActions && (
            <Button size="xs" variant="ghost-muted" disabled={pending} onClick={edit}>
              {gt("Edit Lead")}
            </Button>
          )}
          {(!compactActions || lead.completed) && (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={pending}
              onClick={() => void change(lead.completed ? "reopen" : "complete")}
            >
              {lead.completed ? gt("Reopen goal") : gt("Mark complete")}
            </Button>
          )}
          {(compactActions || ((offerFix || offerRepair || offerWatch) && !lead.completed)) && (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    aria-label={gt("More Lead actions")}
                    disabled={pending}
                    variant="ghost-muted"
                    size="icon-sm"
                  />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {compactActions && <MenuItem onClick={edit}>{gt("Edit Lead")}</MenuItem>}
                {compactActions && !lead.completed && (
                  <MenuItem onClick={() => void change("complete")}>{gt("Mark complete")}</MenuItem>
                )}
                {!lead.completed && offerWatch && (
                  <MenuItem
                    onClick={() => {
                      close();
                      requestWatch(threadRef);
                    }}
                  >
                    {gt("Daily check")}
                  </MenuItem>
                )}
                {!lead.completed && offerRepair && (
                  <MenuItem
                    onClick={() => {
                      close();
                      requestRepair(threadRef);
                    }}
                  >
                    {gt("Fix a project")}
                  </MenuItem>
                )}
                {!lead.completed && offerFix && (
                  <>
                    <MenuItem
                      onClick={() => {
                        close();
                        requestMorning(threadRef);
                      }}
                    >
                      {gt("Morning plan")}
                    </MenuItem>
                    <MenuItem
                      onClick={() => {
                        close();
                        requestFix(threadRef);
                      }}
                    >
                      {gt("Checkout demo")}
                    </MenuItem>
                  </>
                )}
              </MenuPopup>
            </Menu>
          )}
        </div>
      )}
    </div>
  );
}

function LeadSources({
  lead,
  threadRef,
  onOpenThread,
  close,
}: LeadProps & { lead: ThreadLead; close: () => void }) {
  const gt = useGT();
  const { environmentId, threadId } = threadRef;
  useLeadLinkFamilies(environmentId, lead.linkedThreadIds);
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const threads = useThreadShellsForProjectRefs([{ environmentId, projectId: lead.projectId }]);
  const hidden = useHiddenThreadKeys();
  const linked = new Set(lead.linkedThreadIds);
  const visible = threads.filter(
    (thread) =>
      isWorkThread(thread) && !hidden.has(threadKey(scopeThreadRef(environmentId, thread.id))),
  );
  const children = visible.filter(
    (thread) =>
      thread.lineage.relationshipToParent === "subagent" &&
      thread.lineage.parentThreadId === threadId,
  );
  const delegated = new Set(children.map((child) => child.id));
  const rows = visible.filter(
    (thread) => thread.id === threadId || delegated.has(thread.id) || linked.has(thread.id),
  );
  const workers = new Map(lead.workers?.map((worker) => [worker.threadId, worker]));
  const statusRows = rows
    .map((thread) => {
      if (thread.id !== threadId || !thread.pendingSubagentRequest) return thread;
      const shownAtSource = children.some((child) =>
        thread.pendingSubagentRequest === "approval"
          ? child.hasPendingApprovals
          : child.hasPendingUserInput && child.source.pendingRuntimeRequest?.userOnly,
      );
      return shownAtSource ? { ...thread, pendingSubagentRequest: null } : thread;
    })
    .filter(
      (thread) => thread.id !== threadId || !["done", "unknown"].includes(leadWorkStatus(thread)),
    );
  const priority = (thread: (typeof rows)[number]) => {
    const worker = workers.get(thread.id);
    if (!worker) return leadWorkPriority(leadWorkStatus(thread));
    return needsWorkerAttention(workerStatus(worker, thread)) ? 0 : 2;
  };
  statusRows.sort((a, b) => priority(a) - priority(b));
  const agents = projection?.subagents.filter((agent) => agent.childThreadId === null) ?? [];
  const shown = new Set(rows.map((thread) => thread.id));
  const missing = lead.linkedThreadIds.filter(
    (id) => !shown.has(id) && !hidden.has(threadKey(scopeThreadRef(environmentId, id))),
  );
  const hasChildren = projection?.subagents.some((agent) => agent.childThreadId !== null) ?? false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the shell omits idle agents until their family is mounted
  useEffect(() => {
    if (hasChildren) return threadFamilies.mount(appAtomRegistry, environmentId, threadId);
  }, [environmentId, threadId, hasChildren]);

  return (
    <>
      <ul className="max-h-[45dvh] space-y-1 overflow-y-auto">
        {lead.workers
          ?.filter((worker) => !worker.threadId)
          .map((worker) => (
            <li key={worker.requestId + worker.task} className="px-2 py-1.5 text-sm">
              <p className="wrap-anywhere">{worker.task}</p>
              <p className="wrap-anywhere text-xs text-muted-foreground">
                {worker.bot?.name ?? gt("No bot")} ·{" "}
                <WorkerProvider environmentId={environmentId} instanceId={worker.instanceId} /> ·{" "}
                {worker.model}
              </p>
              <p className="wrap-anywhere text-xs font-medium text-warning-foreground">
                <LeadWorkerStatus status={workerStatus(worker)} />
              </p>
            </li>
          ))}
        {statusRows.map((thread) => {
          const worker = workers.get(thread.id);
          const status = worker && workerStatus(worker, thread);
          const needsReview = status
            ? needsWorkerAttention(status)
            : leadWorkPriority(leadWorkStatus(thread)) < 2;
          return (
            <li key={thread.id}>
              <ThreadDetailsControl
                variant="ghost"
                multiline
                onClick={() => onOpenThread(thread.id)}
              >
                <LeadThreadIcon thread={thread} />
                <span
                  className={cn(
                    "flex min-w-0 flex-1 flex-col gap-0.5 text-start",
                    !worker && "sm:flex-row sm:items-center sm:gap-2",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 wrap-anywhere text-sm whitespace-normal">
                      {worker?.task ?? thread.title}
                    </span>
                    <span className="block text-xs wrap-anywhere whitespace-normal text-muted-foreground">
                      {worker ? (
                        <>
                          {worker.bot?.name ?? gt("No bot")} ·{" "}
                          <WorkerProvider
                            environmentId={environmentId}
                            instanceId={worker.instanceId}
                          />{" "}
                          · {worker.model}
                        </>
                      ) : thread.id === threadId ? (
                        gt("This thread")
                      ) : delegated.has(thread.id) ? (
                        gt("Delegated agent")
                      ) : (
                        gt("Linked thread")
                      )}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "text-xs wrap-anywhere whitespace-normal",
                      !worker && "sm:max-w-[40%] sm:text-end",
                      needsReview && "font-medium text-warning-foreground",
                    )}
                  >
                    {status ? <LeadWorkerStatus status={status} /> : <LeadStatus thread={thread} />}
                  </span>
                </span>
                {thread.id !== threadId ? <ArrowUpRightIcon aria-hidden /> : null}
              </ThreadDetailsControl>
            </li>
          );
        })}
        {agents.map((agent) => (
          <AgentSource key={agent.id} agent={agent} threadRef={threadRef} close={close} />
        ))}
        {missing.map((id) => (
          <li key={id}>
            <Button variant="ghost" size="xs" onClick={() => onOpenThread(id)}>
              {gt("Open linked thread · Status unavailable")}
            </Button>
          </li>
        ))}
      </ul>
      {!lead.workers?.length &&
      !lead.linkedThreadIds.length &&
      !children.length &&
      !agents.length ? (
        <p className="p-2 text-xs text-muted-foreground">
          {gt("No delegated agents or linked threads yet.")}
        </p>
      ) : null}
    </>
  );
}

function AgentSource({
  agent,
  threadRef,
  close,
}: {
  agent: OrchestrationV2Subagent;
  threadRef: ScopedThreadRef;
  close: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const opener = useLinkedThreadOpener(threadRef, agent.remoteChild, agent.title);
  return (
    <li>
      <ThreadDetailsControl
        variant="ghost"
        multiline
        onClick={() => {
          close();
          opener?.open("primary");
        }}
      >
        <span className="min-w-0 flex-1 text-start">
          <span className="block truncate text-sm">
            {agent.title ?? gt("Agent", { $context: "delegated agent" })}
          </span>
          <span className="block text-xs text-muted-foreground">{gt("Delegated agent")}</span>
        </span>
        <span className="text-xs">{threadRelationshipStatusLabel(agent.status, messages)}</span>
        {opener ? <ArrowUpRightIcon aria-hidden /> : null}
      </ThreadDetailsControl>
    </li>
  );
}
