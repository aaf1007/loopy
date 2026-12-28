import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChartNoAxesColumnIcon,
  SettingsIcon,
  WorkflowIcon,
} from "lucide-react";
import type { EnvironmentMachineKind } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { T, useGT } from "gt-react";
import { memo } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";

import { useAtomValue } from "@effect/atom-react";
import loopyIconDark from "../../../../../assets/loopy/illustrated/app-icon-dark.svg";
import loopyIconLight from "../../../../../assets/loopy/illustrated/app-icon-light.svg";
import { useClientSettings, useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { shortcutLabelForCommand } from "../../keybindings";
import {
  navigateHistory,
  useCanNavigateHistory,
  type HistoryDirection,
} from "../../navigationHistory";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { cn } from "../../lib/utils";
import { useIssuesSupported, usePullRequestsSupported } from "../../state/environments";
import { APP_BASE_NAME } from "../../branding";
import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarOtterImage,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
  useSidebarStageBackdropVariant,
  type SidebarStageBackdropVariant,
} from "../SidebarStageBackdrop";
import { PixelMascot } from "../bots/PixelMascot";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readPullRequestListPreferences } from "../pullRequest/pullRequestListPreferences";
import { readIssueListPreferences } from "../issue/issueListPreferences";
import { IssueGlyph } from "../issue/issuePresentation";
import { useWorkflowsReachable } from "../workflows/useWorkflowEnvironmentIds";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { observeResize } from "~/lib/observeResize";

function ThreadBrand() {
  const gt = useGT();
  const stage = useEnvironmentStageLabel();
  const mode = useEnvironmentIdentificationMode();
  const channel = mode === "none" ? null : resolveEnvironmentIdentificationPillLabel(stage);
  return (
    <Link
      to="/"
      aria-label={gt("{appName} home", { appName: APP_BASE_NAME })}
      className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1 py-1 text-caption font-medium tracking-tight text-foreground outline-none [-webkit-app-region:no-drag] hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-[23rem]:mr-12"
    >
      <PixelMascot avatar="Sunny" size={17} />
      {APP_BASE_NAME}
      {channel && (
        <span
          data-environment-identification="pill"
          className="absolute ms-20 text-2xs font-normal text-muted-foreground max-sm:hidden"
        >
          {channel}
        </span>
      )}
    </Link>
  );
}

export function ThreadWindowBar({ isElectron }: { isElectron: boolean }) {
  return (
    <div
      data-thread-window-bar=""
      className={cn(
        "fixed inset-x-0 top-0 z-30 flex h-(--workspace-topbar-height) items-center justify-center border-b border-sidebar-border bg-sidebar",
        isElectron && "drag-region",
      )}
    >
      {isElectron && (
        <div className="absolute left-(--workspace-titlebar-content-left) hidden md:flex">
          <HistoryNavigationButton direction="back" onBackdrop={false} />
          <HistoryNavigationButton direction="forward" onBackdrop={false} />
        </div>
      )}
      <ThreadBrand />
    </div>
  );
}

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
  windowBar = false,
}: {
  isElectron: boolean;
  windowBar?: boolean;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    windowBar ? "none" : environmentIdentificationMode,
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)+1px-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant={backdropVariant ? "media-navigation" : "ghost"}
          className="relative top-auto translate-y-0"
          aria-label={gt("Toggle main sidebar")}
        />
      </div>
      {windowBar ? (
        <div className="flex min-w-0 flex-1 justify-center pe-8">
          <ThreadBrand />
        </div>
      ) : (
        <>
          {/* A narrow sidebar drops the pill, then the wordmark, then the brand: history keeps its keys. */}
          <div className="@container/sidebar-header relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5 md:ml-[var(--workspace-titlebar-content-left)]">
            <div className="flex min-w-0 items-center gap-1">
              <SidebarBrand variant={backdropVariant} besideHistory={isElectron} />
              {isElectron ? (
                <div className="hidden items-center md:@min-[3.5rem]/sidebar-header:flex">
                  <HistoryNavigationButton direction="back" onBackdrop={backdropVariant !== null} />
                  <HistoryNavigationButton
                    direction="forward"
                    onBackdrop={backdropVariant !== null}
                  />
                </div>
              ) : null}
            </div>
            {pillLabel ? (
              <div className="ml-1 flex h-7 items-center">
                <Badge data-environment-identification="pill" size="sm" variant="secondary">
                  {pillLabel}
                </Badge>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
});

export interface SidebarHeaderWidths {
  /** Up to the header's content: window controls, sidebar toggle, and the padding around. */
  readonly controls: number;
  readonly full: number;
}

export function SidebarHeaderWidthProbe({
  isElectron,
  onWidthsChange,
}: {
  isElectron: boolean;
  onWidthsChange: (widths: SidebarHeaderWidths) => void;
}) {
  const variant = useSidebarStageBackdropVariant(useEnvironmentIdentificationMode());
  const observeWidths = (probe: HTMLDivElement) => {
    return observeResize(probe, () => {
      const full = probe.getBoundingClientRect().width;
      const content = probe.firstElementChild?.getBoundingClientRect().width ?? 0;
      onWidthsChange({ controls: full - content, full });
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidths}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex gap-1">
        <SidebarBrandMark variant={variant} />
        {isElectron ? <div className="w-[calc(2*var(--workspace-titlebar-control-size))]" /> : null}
      </div>
    </div>
  );
}

function HistoryNavigationButton({
  direction,
  onBackdrop,
}: {
  direction: HistoryDirection;
  onBackdrop: boolean;
}) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const enabled = useCanNavigateHistory(direction);
  const gt = useGT();
  const label = direction === "back" ? gt("Go back") : gt("Go forward");
  const shortcutLabel = shortcutLabelForCommand(
    keybindings,
    direction === "back" ? "navigation.back" : "navigation.forward",
  );
  const Icon = direction === "back" ? ArrowLeftIcon : ArrowRightIcon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            className={cn(
              "[-webkit-app-region:no-drag]",
              onBackdrop && "relative top-auto translate-y-0",
            )}
            disabled={!enabled}
            onClick={() => navigateHistory(direction)}
            size="icon-sm"
            variant={onBackdrop ? "media-navigation" : "ghost"}
          />
        }
      >
        <Icon className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        {label}
        {shortcutLabel ? ` (${shortcutLabel})` : ""}
      </TooltipPopup>
    </Tooltip>
  );
}

function SidebarBrand({
  variant,
  besideHistory,
}: {
  variant: SidebarStageBackdropVariant | null;
  besideHistory: boolean;
}) {
  const gt = useGT();
  return (
    <Link
      aria-label={gt("{appName} home", { appName: APP_BASE_NAME })}
      className={cn(
        "relative z-10 hidden h-7 w-fit min-w-0 items-start overflow-hidden rounded-md outline-hidden focus-visible:ring-2 focus-visible:ring-inset *:flex-wrap",
        // Shown once the mark fits beside the history buttons; a wordmark that does not fit wraps out of view.
        !besideHistory
          ? "md:flex"
          : variant === "preview"
            ? "md:@min-[6.5rem]/sidebar-header:flex"
            : "md:@min-[5.25rem]/sidebar-header:flex",
        variant ? "text-white ring-white" : "text-foreground ring-ring",
      )}
      to="/"
    >
      <SidebarBrandMark variant={variant} />
    </Link>
  );
}

export function SidebarBrandMark({ variant }: { variant: SidebarStageBackdropVariant | null }) {
  const otter = useClientSettings((settings) => settings.sidebarOtter);
  return (
    <span className="flex min-w-0 items-center gap-1">
      {variant === "preview" && otter !== "icon" ? (
        <SidebarOtterImage otter={otter} className="h-7 w-auto shrink-0" />
      ) : (
        <>
          <img alt="" className="my-0.5 size-6 shrink-0 dark:hidden" src={loopyIconLight} />
          <img alt="" className="my-0.5 hidden size-6 shrink-0 dark:block" src={loopyIconDark} />
        </>
      )}
      <span
        className={cn(
          "min-w-0 truncate text-sm font-semibold tracking-tight [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1",
          variant ? "text-white text-shadow-sm text-shadow-black/90" : "text-foreground",
        )}
      >
        {APP_BASE_NAME}
      </span>
    </span>
  );
}

function SidebarUtilityItem({
  icon,
  label,
  onClick,
  tour,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  tour?: string;
}) {
  return (
    <SidebarMenuItem className="min-w-0 basis-8">
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarMenuButton aria-label={label} onClick={onClick} size="icon" data-tour={tour}>
              {icon}
            </SidebarMenuButton>
          }
        />
        <TooltipPopup side="top">{label}</TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}

type SidebarHostProps = { host: { name: string; machine: EnvironmentMachineKind } | null };
const SidebarUtilityMenu = memo(function SidebarUtilityMenu({ host }: SidebarHostProps) {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebar();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const pullRequestsSupported = usePullRequestsSupported();
  const issuesSupported = useIssuesSupported();
  const workflowsReachable = useWorkflowsReachable();
  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };
  const handlePullRequestsClick = () => {
    closeMobileSidebar();
    void navigate({
      to: "/pull-requests",
      search: readPullRequestListPreferences(),
    });
  };
  const handleIssuesClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/issues", search: readIssueListPreferences() });
  };
  const handleWorkflowsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/workflows" });
  };
  const handleSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };

  const handleUsageClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
    void navigate({ to: "/usage" });
  };

  const handleBackClick = () => {
    closeMobileSidebar();
    void navigateToMainApp();
  };

  return (
    <SidebarMenu layout="toolbar">
      {isOnUtilityPage ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : (
        <>
          {host && (
            <SidebarMenuItem className="min-w-0 flex-1">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="flex min-w-0 items-center gap-1.5 ps-2 text-xs text-sidebar-muted-foreground" />
                  }
                >
                  <EnvironmentMachineIcon
                    aria-hidden
                    kind={host.machine}
                    className="size-3.5 shrink-0"
                  />
                  <span className="truncate">{host.name}</span>
                </TooltipTrigger>
                <TooltipPopup side="top">{host.name}</TooltipPopup>
              </Tooltip>
            </SidebarMenuItem>
          )}
          {pullRequestsSupported ? (
            <SidebarUtilityItem
              icon={<PullRequestGlyph.pullRequest />}
              label={gt("Pull requests")}
              onClick={handlePullRequestsClick}
            />
          ) : null}
          {issuesSupported ? (
            <SidebarUtilityItem
              icon={<IssueGlyph.issue />}
              label={gt("Issues", { $context: "sidebar link to the list of issues" })}
              onClick={handleIssuesClick}
            />
          ) : null}
          {workflowsReachable ? (
            <SidebarUtilityItem
              icon={<WorkflowIcon />}
              label={gt("Workflows")}
              onClick={handleWorkflowsClick}
            />
          ) : null}
          <SidebarUtilityItem
            icon={<ChartNoAxesColumnIcon />}
            label={gt("Usage")}
            onClick={handleUsageClick}
          />
          <SidebarUtilityItem
            icon={<SettingsIcon />}
            label={gt("Settings")}
            tour="settings"
            onClick={handleSettingsClick}
          />
        </>
      )}
      <SidebarThreadUndoNotice />
      <SidebarUpdatePill />
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter({ host }: SidebarHostProps) {
  return (
    <SidebarFooter>
      <SidebarProviderUpdatePill />
      <SidebarUpdateArchitectureWarning />
      <SidebarUtilityMenu host={host} />
    </SidebarFooter>
  );
});
