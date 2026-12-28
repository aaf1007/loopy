import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import {
  groupWorkThreads,
  resolveCheckoutWork,
  WORK_DONE_PAGE_SIZE,
  WORK_GROUPS,
  type WorkGroup,
} from "@t3tools/client-runtime/state/work-groups";
import { resolveThreadCurrentPullRequestLink } from "@t3tools/client-runtime/thread-pull-requests";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import type { FixWorkItem, ScopedProjectRef } from "@t3tools/contracts";
import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { environmentShell } from "~/state/shell";

import { isElectron } from "~/env";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useThreadActions } from "~/hooks/useThreadActions";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import { cn } from "~/lib/utils";
import {
  useHiddenThreadKeys,
  useProject,
  useQuietThreadShells,
  useServerConfigs,
} from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";

import { ThreadDetailsThreadPrRows } from "../chat/ThreadDetailsPrRows";
import { RelativeTime } from "../RelativeTime";
import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "../Sidebar.logic";
import { ThreadStatusLabel } from "../ThreadStatusIndicators";
import {
  PullRequestChecksGlyph,
  PullRequestReviewDecisionGlyph,
} from "../pullRequest/pullRequestPresentation";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { resolveWorkProjectGroup, type WorkSearch } from "./workSearch";

const GROUP_LABELS: Record<WorkGroup, string> = {
  "needs-you": msg("Needs you", { $context: "work group: threads waiting on the user" }),
  working: msg("Working", { $context: "work group" }),
  failed: msg("Failed", { $context: "work group" }),
  "ready-to-merge": msg("Ready to merge", { $context: "work group: pull request" }),
  "ready-for-review": msg("Ready for review", { $context: "work group: pull request" }),
  done: msg("Done", { $context: "work group" }),
};

interface WorkActions {
  readonly canSettle: (thread: EnvironmentThreadShell) => boolean;
  readonly settle: (thread: EnvironmentThreadShell) => void;
  readonly unsettle: (thread: EnvironmentThreadShell) => void;
}

type WorkThread = EnvironmentThreadShell & { readonly checkout?: FixWorkItem["status"] };

const checkoutWorkAtom = Atom.family((projects: ReadonlyArray<ScopedProjectRef> | undefined) =>
  Atom.make((get) => {
    const entries = new Map<string, FixWorkItem["status"]>();
    for (const { environmentId, projectId } of projects ?? []) {
      const config = get(environmentPresentations.serverConfigsAtom).get(environmentId);
      if (
        !config?.environment.capabilities.privateFixes ||
        get(environmentShell.statusAtom(environmentId)) !== "live" ||
        !get(serverEnvironment.privateFixAction.permissionAtom(environmentId))
      )
        continue;
      const result = get(serverEnvironment.privateFixWork({ environmentId, input: { projectId } }));
      if (result._tag !== "Success") continue;
      for (const item of result.value) {
        entries.set(scopedThreadKey(scopeThreadRef(environmentId, item.threadId)), item.status);
      }
    }
    return entries;
  }),
);

export function WorkPage() {
  const search = useSearch({ from: "/_chat/work" });
  const navigate = useNavigate();
  const gt = useGT();
  const resolve = useMessages();
  const groups = pickableProjectGroups(useSidebarProjectGroups());
  const group = resolveWorkProjectGroup(groups, search);
  const threads = useQuietThreadShells();
  const hiddenThreadKeys = useHiddenThreadKeys();
  const serverConfigs = useServerConfigs();
  const { settleThread, unsettleThread } = useThreadActions();
  const [doneLimit, setDoneLimit] = useState(WORK_DONE_PAGE_SIZE);
  const board = search.view === "board";

  const memberKeys = new Set(
    group?.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`) ?? [],
  );
  const projectThreads = threads.filter(
    (thread) =>
      memberKeys.has(`${thread.environmentId}:${thread.projectId}`) &&
      !hiddenThreadKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))),
  );
  const checkoutWork = useAtomValue(checkoutWorkAtom(group?.memberProjectRefs));
  const grouped = groupWorkThreads<WorkThread>(
    checkoutWork.size
      ? projectThreads.map((thread) => {
          const checkout = checkoutWork.get(
            scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          );
          return checkout ? { ...thread, checkout } : thread;
        })
      : projectThreads,
  );
  const titles = new Map(
    projectThreads.map((thread) => [
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
      thread.title,
    ]),
  );
  const actions: WorkActions = {
    canSettle: (thread) => serverConfigs.has(thread.environmentId),
    settle: (thread) => void settleThread(scopeThreadRef(thread.environmentId, thread.id)),
    unsettle: (thread) => void unsettleThread(scopeThreadRef(thread.environmentId, thread.id)),
  };
  const select = (next: WorkSearch) => void navigate({ to: "/work", search: next, replace: true });
  const projectSearch =
    group === null
      ? {}
      : {
          env: group.memberProjectRefs[0]?.environmentId,
          project: group.memberProjectRefs[0]?.projectId,
        };
  const total = WORK_GROUPS.reduce((sum, key) => sum + grouped[key].length, 0);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt("Work breadcrumb")} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page listing a project's threads by what they need">Work</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {groups.length > 0 && group !== null ? (
            <Select
              value={group.projectKey}
              onValueChange={(value) => {
                const next = groups.find((candidate) => candidate.projectKey === value);
                const ref = next?.memberProjectRefs[0];
                if (ref !== undefined) {
                  setDoneLimit(WORK_DONE_PAGE_SIZE);
                  select({ ...search, env: ref.environmentId, project: ref.projectId });
                }
              }}
            >
              <SelectTrigger size="sm" aria-label={gt("Project")} className="w-auto max-w-64">
                <SelectValue>{group.displayName}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {groups.map((candidate) => (
                  <SelectItem key={candidate.projectKey} value={candidate.projectKey}>
                    {candidate.displayName}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          <ToggleGroup
            aria-label={gt("Work layout")}
            size="sm"
            value={[board ? "board" : "list"]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "board" || value === "list") {
                select({
                  ...search,
                  ...projectSearch,
                  view: value === "board" ? "board" : undefined,
                });
              }
            }}
          >
            <Toggle value="list">
              <T context="work layout">List</T>
            </Toggle>
            <Toggle value="board">
              <T context="work layout">Board</T>
            </Toggle>
          </ToggleGroup>
        </WorkspacePageHeader>
        {group === null ? (
          <WorkEmpty
            title={gt("No projects yet")}
            description={gt("Add a project to see its threads here.")}
          />
        ) : total === 0 ? (
          <WorkEmpty
            title={gt("Nothing here yet")}
            description={gt("Threads in {project} show here, grouped by what they need.", {
              project: group.displayName,
            })}
          />
        ) : board ? (
          <div className="grid min-h-0 flex-1 auto-cols-[minmax(16rem,1fr)] grid-flow-col gap-3 overflow-x-auto p-3">
            {WORK_GROUPS.map((key) => (
              <section
                key={key}
                aria-label={resolve(GROUP_LABELS[key])}
                className="flex min-h-0 flex-col rounded-lg border bg-muted/30"
              >
                <WorkGroupHeading group={key} count={grouped[key].length} />
                <ul className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
                  {limitDone(key, grouped[key], doneLimit).map((thread) => (
                    <WorkThreadItem
                      key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                      thread={thread}
                      group={key}
                      parentTitle={parentTitle(thread, titles)}
                      actions={actions}
                      card
                    />
                  ))}
                </ul>
                <ShowMore
                  group={key}
                  total={grouped[key].length}
                  limit={doneLimit}
                  onMore={setDoneLimit}
                />
              </section>
            ))}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-4">
              {WORK_GROUPS.filter((key) => grouped[key].length > 0).map((key) => (
                <section key={key} aria-label={resolve(GROUP_LABELS[key])}>
                  <WorkGroupHeading group={key} count={grouped[key].length} />
                  <ul className="flex flex-col divide-y rounded-lg border">
                    {limitDone(key, grouped[key], doneLimit).map((thread) => (
                      <WorkThreadItem
                        key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
                        thread={thread}
                        group={key}
                        parentTitle={parentTitle(thread, titles)}
                        actions={actions}
                        card={false}
                      />
                    ))}
                  </ul>
                  <ShowMore
                    group={key}
                    total={grouped[key].length}
                    limit={doneLimit}
                    onMore={setDoneLimit}
                  />
                </section>
              ))}
            </div>
          </div>
        )}
      </div>
    </SidebarInset>
  );
}

function limitDone(
  group: WorkGroup,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  limit: number,
): ReadonlyArray<EnvironmentThreadShell> {
  return group === "done" ? threads.slice(0, limit) : threads;
}

function parentTitle(
  thread: EnvironmentThreadShell,
  titles: ReadonlyMap<string, string>,
): string | null {
  const parentId = thread.lineage.parentThreadId;
  if (parentId === null || thread.lineage.relationshipToParent !== "subagent") return null;
  return titles.get(scopedThreadKey(scopeThreadRef(thread.environmentId, parentId))) ?? null;
}

function WorkEmpty({ title, description }: { title: string; description: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function WorkGroupHeading({ group, count }: { group: WorkGroup; count: number }) {
  const resolve = useMessages();
  return (
    <h2 className="flex items-center gap-2 px-2 py-2 text-xs font-medium text-muted-foreground">
      {resolve(GROUP_LABELS[group])}
      <span className="tabular-nums text-muted-foreground/70">{count}</span>
    </h2>
  );
}

function ShowMore({
  group,
  total,
  limit,
  onMore,
}: {
  group: WorkGroup;
  total: number;
  limit: number;
  onMore: (limit: number) => void;
}) {
  if (group !== "done" || total <= limit) return null;
  return (
    <div className="flex justify-center p-2">
      <Button size="sm" variant="ghost" onClick={() => onMore(limit + WORK_DONE_PAGE_SIZE)}>
        <T>Show more</T>
      </Button>
    </div>
  );
}

function WorkThreadItem({
  thread,
  group,
  parentTitle,
  actions,
  card,
}: {
  thread: WorkThread;
  group: WorkGroup;
  parentTitle: string | null;
  actions: WorkActions;
  card: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const openPrLink = useOpenPrLink();
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  const checkout = resolveCheckoutWork(thread);
  const status = resolveThreadStatusPill({
    thread: {
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt),
    },
  });
  const link = resolveThreadCurrentPullRequestLink(thread.pullRequests);
  const snapshot = link?.snapshot ?? null;
  const settled = thread.settledOverride === "settled";
  const title = thread.title.trim() || gt("Untitled thread");

  return (
    <li
      data-work-group={group}
      className={cn(
        "group/work-row flex min-w-0 gap-2",
        card
          ? "flex-col rounded-md border bg-background p-2.5 shadow-xs"
          : "items-center px-3 py-2 hover:bg-accent/40",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {/* The group already says it is working, so the row stays still. */}
        {checkout ? (
          <span
            className={cn(
              "shrink-0 text-xs",
              checkout === "failed" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {checkout === "checking"
              ? gt("Testing checkout")
              : checkout === "review"
                ? gt("Review checkout")
                : checkout === "failed"
                  ? gt("Checkout checks failed")
                  : gt("Recheck checkout")}
          </span>
        ) : status ? (
          <ThreadStatusLabel status={{ ...status, pulse: false }} compact />
        ) : (
          <span aria-hidden className="size-3.5 shrink-0" />
        )}
        <button
          type="button"
          className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() =>
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(threadRef),
            })
          }
        >
          {title}
          {parentTitle === null ? null : (
            <span className="ms-2 text-xs text-muted-foreground">
              {gt("in {parent}", { parent: parentTitle, $context: "subagent of a thread" })}
            </span>
          )}
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {link === null ? null : (
          <button
            type="button"
            className="inline-flex cursor-pointer items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-label={gt("Open pull request #{number}", { number: link.number })}
            onClick={(event) => void openPrLink(event, link.url)}
          >
            {snapshot?.checksState ? <PullRequestChecksGlyph state={snapshot.checksState} /> : null}
            {snapshot?.reviewDecision ? (
              <PullRequestReviewDecisionGlyph decision={snapshot.reviewDecision} />
            ) : null}
            <span className="tabular-nums">#{link.number}</span>
          </button>
        )}
        <span className="tabular-nums">
          <RelativeTime timestamp={thread.updatedAt} />
        </span>
        {group === "ready-to-merge" ? <WorkMergeButton thread={thread} /> : null}
        {group === "working" || !actions.canSettle(thread) ? null : settled ? (
          <Button size="xs" variant="ghost" onClick={() => actions.unsettle(thread)}>
            <T context="thread action">Un-settle</T>
          </Button>
        ) : (
          <Button size="xs" variant="ghost" onClick={() => actions.settle(thread)}>
            <T context="thread action">Settle</T>
          </Button>
        )}
      </div>
    </li>
  );
}

/** Merging reads the pull request's detail, so it loads only once the popover opens. */
function WorkMergeButton({ thread }: { thread: EnvironmentThreadShell }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="xs" variant="outline" />}>
        <T context="pull request action">Merge</T>
      </PopoverTrigger>
      <PopoverPopup width="lg" padding="compact" align="end">
        {open ? <WorkMergeRow thread={thread} onActed={() => setOpen(false)} /> : null}
      </PopoverPopup>
    </Popover>
  );
}

function WorkMergeRow({
  thread,
  onActed,
}: {
  thread: EnvironmentThreadShell;
  onActed: () => void;
}) {
  const project = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  return (
    <ThreadDetailsThreadPrRows
      threadRef={scopeThreadRef(thread.environmentId, thread.id)}
      project={project}
      onActed={onActed}
    />
  );
}
