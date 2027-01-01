import {
  activeLaunchBot,
  launchSourceBot,
} from "@t3tools/client-runtime/state/home-launch-approval";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  acceptsWorkRevision,
  type FixOrigin,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ArrowRightIcon, ArrowUpRightIcon, Columns2Icon } from "lucide-react";
import { use, useId, useState, type ReactNode } from "react";
import { create } from "zustand";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { observeResize } from "~/lib/observeResize";
import { useQuietThreadShell } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useBots, useOpenBotHome } from "../bots/useBots";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { TiledThreadContext } from "./backgroundThread";
import { addGroup, groupContaining, useSplitViews, type SplitViews } from "./splitViews";
import { readTimelinePosition, rememberTimelinePosition } from "./timelineScrollAnchoring";
import { layoutThreadSelection, threadSplitOptions } from "./threadLayout";

// Home is private. Keep the return path in this tab, out of worker lineage and shared URLs.
const useWorkerOrigins = create<ReadonlyMap<string, ScopedThreadRef>>(() => new Map());

// The virtualizer can still be recycling rows above the viewport on a quick
// handoff. Anchor the return to the actual card the user just opened.
export function rememberHandoff(home: ScopedThreadRef, trigger: HTMLElement) {
  const row = trigger.closest<HTMLElement>("[data-timeline-row-id]");
  const rowId = row?.dataset.timelineRowId;
  const viewport = row?.closest<HTMLElement>(".messages-timeline-scroll");
  if (
    !row ||
    !rowId ||
    !viewport ||
    viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1
  )
    return;
  const key = scopedThreadKey(home);
  rememberTimelinePosition(
    key,
    {
      ...readTimelinePosition(key),
      rowId,
      offsetWithinRow: viewport.getBoundingClientRect().top - row.getBoundingClientRect().top,
      scrollOffset: viewport.scrollTop,
      atEnd: false,
    },
    false,
  );
}

function canPair(state: SplitViews, home: ScopedThreadRef, worker: ScopedThreadRef) {
  return (
    state.routeKey === scopedThreadKey(home) &&
    state.current === null &&
    home.environmentId === worker.environmentId &&
    home.threadId !== worker.threadId &&
    !groupContaining(state, scopedThreadKey(home)) &&
    !groupContaining(state, scopedThreadKey(worker))
  );
}

export function BotWorkerActions({
  home,
  worker,
  onOpen,
  rememberOrigin = true,
  openVariant = "inverse",
  summary,
  children,
}: {
  home: ScopedThreadRef;
  worker: ScopedThreadRef;
  onOpen: () => void;
  rememberOrigin?: boolean;
  openVariant?: "inverse" | "outline";
  summary?: ReactNode;
  children?: ReactNode;
}) {
  const gt = useGT();
  const summaryId = useId();
  const desktop = useMediaQuery("md");
  const eligible = useSplitViews((state) => canPair(state, home, worker));
  const tiled = use(TiledThreadContext);
  const beside = useSplitViews(
    (state) => tiled && groupContaining(state, scopedThreadKey(worker))?.id === state.current,
  );
  const [fits, setFits] = useState(false);
  const measure = (node: HTMLDivElement | null) => {
    const workspace = node?.closest("[data-thread-workspace]");
    if (!desktop || !eligible || !workspace) return;
    return observeResize(workspace, () =>
      setFits(threadSplitOptions(workspace.getBoundingClientRect()).right),
    );
  };
  const open = (trigger: HTMLElement, workspace?: Element | null) => {
    rememberHandoff(home, trigger);
    if (rememberOrigin) {
      useWorkerOrigins.setState(
        (origins) => new Map(origins).set(scopedThreadKey(worker), home),
        true,
      );
    }
    if (desktop && workspace) {
      useSplitViews.refresh();
      const state = useSplitViews.getState();
      const size = workspace.getBoundingClientRect();
      if (canPair(state, home, worker) && threadSplitOptions(size).right) {
        const layout = layoutThreadSelection(
          [
            { kind: "server", threadRef: home },
            { kind: "server", threadRef: worker },
          ],
          size,
        );
        if (layout) useSplitViews.setState(addGroup(state, layout, 0));
      }
    }
    onOpen();
  };
  const canSplit = desktop && eligible && fits;
  const openBeside = (trigger: HTMLElement) =>
    open(trigger, trigger.closest("[data-thread-workspace]"));
  if (summary) {
    const label = beside ? gt("Focus thread") : gt("Open in Code");
    return (
      <div ref={measure} className="flex min-w-0 flex-1 items-center rounded-[inherit]">
        <Tooltip>
          <TooltipTrigger
            aria-label={label}
            aria-describedby={summaryId}
            render={
              <button
                type="button"
                className="flex min-h-16 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[inherit] py-2.5 ps-3.5 pe-1 text-start hover:bg-(--chat-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              />
            }
            onClick={(event) => open(event.currentTarget)}
          >
            <span id={summaryId} className="flex min-w-0 flex-1 items-center gap-2">
              {summary}
            </span>
            {beside ? (
              <ArrowRightIcon aria-hidden className="size-4 shrink-0" />
            ) : (
              <ArrowUpRightIcon aria-hidden className="size-4 shrink-0 text-(--chat-sub)" />
            )}
          </TooltipTrigger>
          <TooltipPopup>{label}</TooltipPopup>
        </Tooltip>
        {canSplit && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt("Open beside")}
                  onClick={(event) => openBeside(event.currentTarget)}
                />
              }
            >
              <Columns2Icon aria-hidden />
            </TooltipTrigger>
            <TooltipPopup>
              <T>Open beside</T>
            </TooltipPopup>
          </Tooltip>
        )}
      </div>
    );
  }
  return (
    <div ref={measure} className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Button size="pill" variant={openVariant} onClick={(event) => open(event.currentTarget)}>
        {beside ? <T>Focus thread</T> : <T>Open in Code</T>}
        {beside ? (
          <ArrowRightIcon aria-hidden className="size-3.5" />
        ) : (
          <ArrowUpRightIcon aria-hidden className="size-3.5" />
        )}
      </Button>
      {children}
      {canSplit ? (
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={(event) => openBeside(event.currentTarget)}
        >
          <Columns2Icon aria-hidden />
          <T>Open beside</T>
        </Button>
      ) : null}
    </div>
  );
}

type WorkerLink = {
  worker: ScopedThreadRef;
  onOpenThread: (id: ThreadId) => void;
};

export function BackToBot({
  worker,
  fixOrigin,
  onOpenThread,
}: WorkerLink & { fixOrigin: FixOrigin | undefined }) {
  const gt = useGT();
  const home = useWorkerOrigins((origins) => origins.get(scopedThreadKey(worker)));
  if (!fixOrigin) return home ? <HomeLink home={home} /> : null;
  switch (fixOrigin.kind) {
    case "home":
      return <CheckoutHomeLink worker={worker} origin={fixOrigin} />;
    case "thread":
      return (
        <ReturnLink
          label={fixOrigin.leadRevision ? gt("Back to Lead") : gt("Back to chat")}
          onClick={() => onOpenThread(fixOrigin.threadId)}
        />
      );
    case "draft":
      return (
        <DraftLink
          worker={worker}
          draftId={DraftId.make(fixOrigin.draftId)}
          onOpenThread={onOpenThread}
        />
      );
  }
}

function CheckoutHomeLink({
  worker,
  origin,
}: {
  worker: ScopedThreadRef;
  origin: Extract<FixOrigin, { kind: "home" }>;
}) {
  const gt = useGT();
  const { data } = useBots(worker.environmentId);
  const open = useOpenBotHome(worker.environmentId);
  const bot = data?.bots.find(
    (item) => item.id === origin.id && acceptsWorkRevision(item, origin.revision),
  );
  if (!bot?.enabled) return null;
  return (
    <ReturnLink label={gt("Back to {name}", { name: bot.name })} onClick={() => void open(bot)} />
  );
}

function DraftLink({ worker, draftId, onOpenThread }: WorkerLink & { draftId: DraftId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const promoted = useComposerDraftStore((store) => store.getPromotedDraftRedirect(draftId));
  const active = useComposerDraftStore(
    (store) => store.getDraftSession(draftId)?.environmentId === worker.environmentId,
  );
  if (promoted ? promoted.environmentId !== worker.environmentId : !active) return null;
  return (
    <ReturnLink
      label={gt("Back to draft")}
      onClick={() =>
        promoted
          ? onOpenThread(promoted.threadId)
          : void navigate({ to: "/draft/$draftId", params: { draftId } })
      }
    />
  );
}

function HomeLink({ home }: { home: ScopedThreadRef }) {
  const gt = useGT();
  const navigate = useNavigate();
  const shell = useQuietThreadShell(home);
  const source = launchSourceBot(shell);
  const { data } = useBots(home.environmentId, !!source);
  const bot = activeLaunchBot(data, source, home.threadId);
  if (!shell || shell.archivedAt !== null || shell.deletedAt !== null || !bot) return null;
  return (
    <ReturnLink
      label={gt("Back to {name}", { name: bot.name })}
      onClick={() =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(home),
          resetScroll: false,
        })
      }
    />
  );
}

export function ReturnLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button size="icon-sm" variant="ghost" aria-label={label} onClick={onClick} />}
      >
        <ArrowLeftIcon aria-hidden />
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}
