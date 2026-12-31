import {
  AuthOrchestrationOperateScope,
  type BotSummary,
  type EnvironmentId,
  type FixOrigin,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { T, useGT, Var } from "gt-react";
import {
  ChevronDownIcon,
  EllipsisIcon,
  GitBranchIcon,
  SlidersHorizontalIcon,
  PanelRightIcon,
  PanelRightCloseIcon,
  SquarePenIcon,
} from "lucide-react";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { isTrailingDoubleClick } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ThreadSplitPicker } from "./ThreadSplitPicker";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { toastManager } from "../ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { readLocalApi } from "~/localApi";
import { threadEnvironment } from "../../state/threads";
import { canShareWithGuestAtom } from "./guestShareAvailability";
import { useAtomValue } from "@effect/atom-react";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { openBotPanel } from "../bots/botPanel";
import { TeamButton } from "../bots/BotTeam";
import { AgentChatTitle } from "../bots/AgentChatTitle";
import { BotAvatar } from "../bots/BotAvatar";
import { ProjectFavicon } from "../ProjectFavicon";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { useComposerDraftStore } from "~/composerDraftStore";
import { offerThreadTitleEditor } from "~/threadTitleEditor";
import { useClientSettings } from "../../hooks/useSettings";
import { BackToBot } from "./BotWorkerNavigation";
import { LeadControl } from "./LeadControl";
import { GuestShareIndicator } from "./GuestShareControls";

interface ChatHeaderProps {
  activeThreadEnvironmentId: EnvironmentId;
  activeThreadId: ThreadId;
  activeThreadTitle: string;
  fixOrigin?: FixOrigin | undefined;
  checkout?: { name: string; path: string; onNewThread: () => void } | undefined;
  activeThreadLinkOrigin?: string | null | undefined;
  isServerThread: boolean;
  showThreadTools?: boolean;
  codingAgent?: BotSummary | null;
  onReview?: () => void;
  messenger?: {
    toggleProfile: () => void;
    profileOpen: boolean;
    toggle: () => void;
    open: boolean;
    activeWorkers: number;
    onFresh?: () => void;
  };
  activeProject: EnvironmentProject | null;
  /** The bot whose Home this is: the header names the bot in place of a project and title. */
  homeBot?: Pick<BotSummary, "id" | "name" | "avatar" | "character"> | null | undefined;
  parentThreadLink: { threadId: ThreadId; title: string } | null;
  onOpenThread: (threadId: ThreadId) => void;
  rightPanelOpen: boolean;
  /** A maximized right panel covers this header. */
  covered?: boolean | undefined;
  onNewThreadInProject: () => void;
  onOpenProjectSettings?: (() => void) | undefined;
  onFindInThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
}

function resolveRenameCommit(input: {
  readonly title: string;
  readonly originalTitle: string;
}): { action: "commit"; title: string } | { action: "reject-empty" } | { action: "noop" } {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) return { action: "reject-empty" };
  if (trimmed === input.originalTitle) return { action: "noop" };
  return { action: "commit", title: trimmed };
}

export const ChatHeader = memo(function ChatHeader({
  activeThreadEnvironmentId,
  activeThreadId,
  activeThreadTitle,
  fixOrigin,
  checkout,
  activeThreadLinkOrigin,
  isServerThread,
  showThreadTools = false,
  codingAgent,
  onReview,
  messenger,
  activeProject,
  homeBot,
  parentThreadLink,
  onOpenThread,
  rightPanelOpen,
  covered = false,
  onNewThreadInProject,
  onOpenProjectSettings,
  onFindInThread,
}: ChatHeaderProps) {
  const gt = useGT();
  const activeProjectName = activeProject?.isScratch ? gt("No project") : activeProject?.title;
  const activeProjectCwd = activeProject?.workspaceRoot ?? null;
  const interfaceFont = useClientSettings((settings) => settings.fontFamilySans);
  const breadcrumbContainerRef = useRef<HTMLDivElement>(null);
  const [collapseParentTitle, setCollapseParentTitle] = useState(false);
  const activeThreadRef = scopeThreadRef(activeThreadEnvironmentId, activeThreadId);
  const canOperateThread = useEnvironmentScope(
    activeThreadEnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(activeThreadEnvironmentId));
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [renaming, setRenaming] = useState<{
    threadId: ThreadId;
    environmentId: EnvironmentId;
    title: string;
  } | null>(null);
  if (
    renaming !== null &&
    (renaming.threadId !== activeThreadId ||
      renaming.environmentId !== activeThreadEnvironmentId ||
      !canOperateThread)
  ) {
    setRenaming(null);
  }
  const renamingTitle =
    canOperateThread &&
    renaming?.threadId === activeThreadId &&
    renaming.environmentId === activeThreadEnvironmentId
      ? renaming.title
      : null;
  const isRenamingTitle = renamingTitle !== null;
  const stacked = !!activeProject && !homeBot && !parentThreadLink && !isRenamingTitle;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the breadcrumb list DOM via ResizeObserver, a frame and font loads to collapse the parent title
  useEffect(() => {
    const list = breadcrumbContainerRef.current?.querySelector("ol");
    if (!list || !parentThreadLink) return;
    const measure = () => {
      const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
      const width = Array.from(list.children).reduce(
        (total, item) => {
          const label = item.querySelector('[data-slot="workspace-breadcrumb-text"]');
          const ellipsis = item.querySelector("[data-parent-breadcrumb-ellipsis]");
          return (
            total +
            (item.firstElementChild?.getBoundingClientRect().width ?? 0) +
            (label && getComputedStyle(label).maxWidth === "none"
              ? label.scrollWidth - label.clientWidth
              : 0) -
            (ellipsis?.getBoundingClientRect().width ?? 0)
          );
        },
        gap * (list.children.length - 1),
      );
      setCollapseParentTitle(width > list.clientWidth);
    };
    measure();
    const frame = requestAnimationFrame(measure);
    document.fonts.addEventListener("loadingdone", measure);
    const stopObserving = observeResize(list, measure);
    return () => {
      cancelAnimationFrame(frame);
      document.fonts.removeEventListener("loadingdone", measure);
      stopObserving();
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Title, font and rename changes resize the breadcrumb text without resizing the list, so it re-measures.
    activeProjectName,
    activeThreadTitle,
    parentThreadLink,
    interfaceFont,
    isRenamingTitle,
  ]);
  const renameCommittedRef = useRef(false);
  const agentTitle = messenger && codingAgent && activeProject && !parentThreadLink;
  const startRename = () => {
    if (
      (!isServerThread && !agentTitle) ||
      !readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)
    )
      return;
    renameCommittedRef.current = false;
    setRenaming({
      environmentId: activeThreadEnvironmentId,
      threadId: activeThreadId,
      title: isServerThread
        ? activeThreadTitle
        : (useComposerDraftStore.getState().getDraftSessionByRef(activeThreadRef)?.chatName ?? ""),
    });
  };
  const startRenameStable = useStableCallback(startRename);
  const activeThreadKey = scopedThreadKey(activeThreadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the command palette renames in this title, so it has to know which thread's title editor is on screen
  useEffect(() => {
    if (!isServerThread || covered) return;
    return offerThreadTitleEditor({ threadKey: activeThreadKey, startRename: startRenameStable });
  }, [activeThreadKey, covered, isServerThread, startRenameStable]);
  const commitRename = (title: string) => {
    setRenaming(null);
    if (!readEnvironmentScope(activeThreadEnvironmentId, AuthOrchestrationOperateScope)) return;
    const resolution = resolveRenameCommit({
      title,
      originalTitle: renamingTitle ?? activeThreadTitle,
    });
    if (resolution.action === "reject-empty") {
      toastManager.add({ type: "warning", title: gt("Thread title cannot be empty") });
      return;
    }
    if (resolution.action === "noop") return;
    if (!isServerThread) {
      useComposerDraftStore
        .getState()
        .setDraftThreadContext(activeThreadRef, { chatName: resolution.title });
      return;
    }
    void updateThreadMetadata({
      environmentId: activeThreadEnvironmentId,
      input: { threadId: activeThreadId, title: resolution.title },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt("Failed to rename thread"),
          description: error instanceof Error ? error.message : gt("An error occurred."),
        });
      }
    });
  };
  const { openMenu, closeMenu } = useThreadActionMenu({
    threadRef: isServerThread ? activeThreadRef : null,
    projectCwd: activeProjectCwd,
    onStartRename: startRename,
    onFind: onFindInThread,
    canShareWithGuest,
  });
  const openMenuFromTitle = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (isTrailingDoubleClick(event.detail)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    openMenu({ x: rect.left, y: rect.bottom + 4 }, contextMenuSourceOf(event));
  };
  // A native menu takes the second click, so only the in-page menu lets a double-click reach here.
  const handleTitleDoubleClick = (event: ReactMouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as HTMLElement).closest("[data-thread-title-chevron]") !== null) return;
    closeMenu();
    startRename();
  };
  const handleHeaderContextMenu = (event: ReactMouseEvent) => {
    if (renamingTitle !== null) return;
    if (!isServerThread && onOpenProjectSettings === undefined) return;
    event.preventDefault();
    if (!isServerThread) {
      const api = readLocalApi();
      if (!api) return;
      void api.contextMenu
        .show(
          [{ id: "project-settings", label: gt("Project settings"), icon: "settings" }],
          { x: event.clientX, y: event.clientY },
          contextMenuSourceOf(event),
        )
        .then((action) => {
          if (action === "project-settings") onOpenProjectSettings?.();
        });
      return;
    }
    openMenu({ x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      renameCommittedRef.current = true;
      commitRename(event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      renameCommittedRef.current = true;
      setRenaming(null);
    }
  };
  const person = codingAgent ?? (messenger && homeBot);
  if (messenger && person && !parentThreadLink && (!isRenamingTitle || agentTitle)) {
    const panelOpen = codingAgent ? messenger.open : messenger.profileOpen;
    const toggleWorkspace = codingAgent
      ? panelOpen
        ? messenger.toggle
        : (onReview ?? messenger.toggle)
      : messenger.toggleProfile;
    const PanelIcon = codingAgent && panelOpen ? PanelRightCloseIcon : PanelRightIcon;
    return (
      <div
        className="messenger-header @container/agent-header"
        onContextMenu={handleHeaderContextMenu}
      >
        <div className="messenger-header-start">
          {isServerThread && (
            <BackToBot worker={activeThreadRef} fixOrigin={fixOrigin} onOpenThread={onOpenThread} />
          )}
          <TeamButton
            environmentId={activeThreadEnvironmentId}
            leadId={person.id}
            thread={activeThreadRef}
            {...(codingAgent && activeProject && { projectId: activeProject.id })}
            labeled
          />
        </div>
        {codingAgent && activeProject ? (
          <AgentChatTitle
            agent={codingAgent}
            active={activeThreadRef}
            title={isServerThread ? activeThreadTitle : null}
            project={activeProject.title}
            onDetails={messenger.toggleProfile}
            activeWorkers={messenger.activeWorkers}
            {...(messenger.onFresh && { onFresh: messenger.onFresh })}
            {...(canOperateThread && { onRename: startRename })}
            {...(renamingTitle !== null && {
              edit: { initial: renamingTitle, save: commitRename, cancel: () => setRenaming(null) },
            })}
          />
        ) : (
          <button
            type="button"
            className="messenger-profile"
            aria-label={gt("{name} details", { name: person.name })}
            onClick={toggleWorkspace}
          >
            <BotAvatar avatar={person} size={22} />
            <span className="truncate" dir={textDirection(person.name)}>
              {person.name}
            </span>
            <span className="sr-only">{gt("Home · No project")}</span>
          </button>
        )}
        <div className="messenger-header-end">
          {isServerThread && (
            <>
              <LeadControl threadRef={activeThreadRef} onOpenThread={onOpenThread} />
              <GuestShareIndicator threadRef={activeThreadRef} />
              <button
                type="button"
                className="messenger-icon messenger-more"
                aria-label={gt("Thread actions for {title}", {
                  title: codingAgent ? activeThreadTitle : person.name,
                })}
                onClick={openMenuFromTitle}
              >
                <EllipsisIcon size={17} />
              </button>
            </>
          )}
          {codingAgent?.enabled && (
            <button
              type="button"
              className="messenger-icon"
              aria-label={gt("New chat")}
              onClick={() =>
                openBotPanel({
                  environmentId: activeThreadEnvironmentId,
                  newChatFor: codingAgent.id,
                })
              }
            >
              <SquarePenIcon size={18} strokeWidth={1.65} />
            </button>
          )}
          <button
            type="button"
            className="messenger-icon"
            aria-label={
              codingAgent
                ? onReview && !panelOpen
                  ? gt("Review changes")
                  : gt("Toggle right panel")
                : gt("Bot details")
            }
            aria-pressed={panelOpen}
            onClick={toggleWorkspace}
          >
            <PanelIcon size={18} strokeWidth={1.65} />
          </button>
        </div>
      </div>
    );
  }
  return (
    <div
      ref={breadcrumbContainerRef}
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2 sm:gap-3",
        stacked && showThreadTools && "@container/chat-actions",
        homeBot ? "px-8" : rightPanelOpen && "pe-10",
        "in-data-thread-tiled:pe-8 in-data-thread-tiled:ps-0",
        homeBot &&
          "in-data-thread-tiled:@min-[21rem]/chat-header:ps-(--workspace-controls-right) in-data-thread-tiled:@min-[21rem]/chat-header:ms-3",
        "@max-[14rem]/chat-header:absolute @max-[14rem]/chat-header:inset-x-5 @max-[14rem]/chat-header:bottom-2 @max-[14rem]/chat-header:pr-0",
      )}
      onContextMenu={handleHeaderContextMenu}
    >
      {isServerThread ? (
        <BackToBot worker={activeThreadRef} fixOrigin={fixOrigin} onOpenThread={onOpenThread} />
      ) : null}
      <WorkspaceBreadcrumb
        ariaLabel={gt("Thread breadcrumb")}
        className={cn("flex-1", !homeBot && "overflow-clip [overflow-clip-margin:2px]")}
        stacked={stacked}
      >
        {activeProject && !homeBot ? (
          <>
            <WorkspaceBreadcrumbItem className="shrink">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt("New thread in {project}", { project: activeProjectName })}
                      onClick={onNewThreadInProject}
                      className="inline-flex min-h-5 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground pointer-coarse:min-h-6 transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    />
                  }
                >
                  {!stacked && <ProjectFavicon project={activeProject} className="size-3.5" />}
                  <MiddleTruncate
                    data-slot="workspace-breadcrumb-text"
                    className={
                      stacked
                        ? undefined
                        : "max-[29rem]:hidden @min-[14rem]/chat-header:@max-[29rem]/chat-header:hidden"
                    }
                    value={activeProjectName ?? ""}
                    showTitle={false}
                    variant="cap-aligned"
                  />
                </TooltipTrigger>
                <TooltipPopup side="top">
                  <T>
                    New thread in <Var>{activeProjectName}</Var>
                  </T>
                </TooltipPopup>
              </Tooltip>
            </WorkspaceBreadcrumbItem>
            {(!stacked || checkout) && (
              <WorkspaceBreadcrumbSeparator
                className={cn(stacked && "max-[32rem]:hidden @max-[32rem]/chat-header:hidden")}
              >
                <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbSeparator>
            )}
          </>
        ) : null}
        {checkout ? (
          <>
            <WorkspaceBreadcrumbItem className="max-w-[35%] shrink max-[32rem]:hidden @max-[32rem]/chat-header:hidden">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt("New thread in {checkout}", { checkout: checkout.name })}
                      className="inline-flex min-h-5 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground pointer-coarse:min-h-6 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      onClick={checkout.onNewThread}
                      disabled={!canOperateThread}
                    />
                  }
                >
                  <GitBranchIcon aria-hidden className="size-3.5 shrink-0" />
                  <MiddleTruncate
                    data-slot="workspace-breadcrumb-text"
                    value={checkout.name}
                    showTitle={false}
                    variant="cap-aligned"
                  />
                </TooltipTrigger>
                <TooltipPopup>
                  <div>{gt("New thread in {checkout}", { checkout: checkout.name })}</div>
                  <div className="max-w-80 break-all">{checkout.path}</div>
                </TooltipPopup>
              </Tooltip>
            </WorkspaceBreadcrumbItem>
            {!stacked && (
              <WorkspaceBreadcrumbSeparator className="max-[32rem]:hidden @max-[32rem]/chat-header:hidden" />
            )}
          </>
        ) : null}
        {parentThreadLink ? (
          <>
            <WorkspaceBreadcrumbItem>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label={gt("Open parent thread: {title}", {
                        title: parentThreadLink.title,
                      })}
                      onClick={() => onOpenThread(parentThreadLink.threadId)}
                      className="inline-flex min-w-0 max-w-full cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    />
                  }
                >
                  <WorkspaceBreadcrumbText
                    aria-hidden
                    className={collapseParentTitle ? "w-0" : undefined}
                  >
                    {parentThreadLink.title}
                  </WorkspaceBreadcrumbText>
                  {collapseParentTitle ? (
                    <span aria-hidden data-parent-breadcrumb-ellipsis>
                      ...
                    </span>
                  ) : null}
                </TooltipTrigger>
                <TooltipPopup side="top">{parentThreadLink.title}</TooltipPopup>
              </Tooltip>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbSeparator>
          </>
        ) : null}
        <WorkspaceBreadcrumbItem
          current
          className={cn(
            "min-w-10 flex-1",
            homeBot && "justify-center",
            stacked && "order-first basis-full text-sm",
          )}
        >
          {renamingTitle !== null ? (
            <input
              autoFocus
              dir="auto"
              aria-label={gt("Thread title")}
              className="min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-foreground outline-hidden ring-1 ring-inset ring-ring/50 focus-visible:ring-ring"
              defaultValue={renamingTitle}
              onBlur={(event) => {
                if (renameCommittedRef.current) return;
                if (
                  event.relatedTarget instanceof HTMLElement &&
                  event.relatedTarget.closest("button")
                ) {
                  setRenaming(null);
                  return;
                }
                commitRename(event.currentTarget.value);
              }}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={handleRenameKeyDown}
            />
          ) : homeBot ? (
            <div className="flex h-10 min-w-0 items-center rounded-full border border-foreground/5 bg-card pe-2 ps-3 shadow-chat md:h-[2.6875rem]">
              <BotHomeTitle bot={homeBot} environmentId={activeThreadEnvironmentId} />
              {isServerThread && (
                <button
                  type="button"
                  aria-label={gt("Thread actions for {title}", { title: homeBot.name })}
                  aria-haspopup="menu"
                  onClick={openMenuFromTitle}
                  className="cursor-pointer rounded-sm p-1 text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <ChevronDownIcon aria-hidden data-thread-title-chevron className="size-3.5" />
                </button>
              )}
            </div>
          ) : isServerThread ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt("Thread actions for {title}", {
                      title: activeThreadTitle,
                    })}
                    aria-haspopup="menu"
                    onClick={openMenuFromTitle}
                    onDoubleClick={canOperateThread ? handleTitleDoubleClick : undefined}
                    className="group/thread-title inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-sm text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />
                }
              >
                <h2 className="min-w-0" dir={textDirection(activeThreadTitle)}>
                  <WorkspaceBreadcrumbText>{activeThreadTitle}</WorkspaceBreadcrumbText>
                </h2>
                <ChevronDownIcon
                  aria-hidden
                  data-thread-title-chevron
                  className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/thread-title:opacity-100 group-focus-visible/thread-title:opacity-100"
                />
              </TooltipTrigger>
              <TooltipPopup side="top">{activeThreadTitle}</TooltipPopup>
            </Tooltip>
          ) : (
            <Tooltip>
              <TooltipTrigger
                render={
                  <h2
                    aria-label={activeThreadTitle}
                    className="min-w-0 flex-1"
                    dir={textDirection(activeThreadTitle)}
                  />
                }
              >
                <WorkspaceBreadcrumbText>{activeThreadTitle}</WorkspaceBreadcrumbText>
              </TooltipTrigger>
              <TooltipPopup side="top">{activeThreadTitle}</TooltipPopup>
            </Tooltip>
          )}
          {renamingTitle === null && activeThreadLinkOrigin ? (
            <Tooltip>
              <TooltipTrigger render={<Badge variant="info" size="sm" />}>
                <T>
                  From <Var>{activeThreadLinkOrigin}</Var>
                </T>
              </TooltipTrigger>
              <TooltipPopup side="top">
                <T>
                  Started by an agent on <Var>{activeThreadLinkOrigin}</Var> through a linked
                  environment.
                </T>
              </TooltipPopup>
            </Tooltip>
          ) : null}
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      {homeBot && !rightPanelOpen && (
        <button
          type="button"
          className="absolute end-3 flex size-8 cursor-pointer in-data-thread-tiled:hidden items-center justify-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={gt("Bot details")}
          onClick={() =>
            openBotPanel({
              environmentId: activeThreadEnvironmentId,
              botId: homeBot.id,
              details: true,
            })
          }
        >
          <SlidersHorizontalIcon aria-hidden className="size-4" />
        </button>
      )}
      {isServerThread && !homeBot && activeProject ? (
        <LeadControl threadRef={activeThreadRef} onOpenThread={onOpenThread} />
      ) : null}
      {showThreadTools && stacked && !rightPanelOpen && !covered && (
        <div className="hidden shrink-0 items-center gap-1 md:@min-[40rem]/chat-actions:flex">
          <ThreadSplitPicker source={activeThreadRef} />
          {isServerThread || onOpenProjectSettings ? (
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={isServerThread ? gt("More thread actions") : gt("Project settings")}
              onClick={isServerThread ? openMenuFromTitle : onOpenProjectSettings}
            >
              <EllipsisIcon aria-hidden className="size-4" />
            </Button>
          ) : null}
        </div>
      )}
      {isServerThread ? <GuestShareIndicator threadRef={activeThreadRef} /> : null}
    </div>
  );
});

function BotHomeTitle({
  bot,
  environmentId,
}: {
  bot: Pick<BotSummary, "id" | "name" | "avatar" | "character">;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  return (
    <>
      <button
        type="button"
        aria-label={gt("{name} details", { name: bot.name })}
        className="inline-flex min-w-0 items-center gap-2 rounded-full px-0.5 py-1.5 pe-1 enabled:cursor-pointer enabled:hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => openBotPanel({ environmentId, botId: bot.id, details: true })}
      >
        <BotAvatar avatar={bot} size={23} />
        <WorkspaceBreadcrumbText dir={textDirection(bot.name)}>{bot.name}</WorkspaceBreadcrumbText>
      </button>
      <TeamButton environmentId={environmentId} leadId={bot.id} />
      <span className="sr-only">{gt("Home · No project")}</span>
    </>
  );
}
