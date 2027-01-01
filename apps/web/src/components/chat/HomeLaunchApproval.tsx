import { fileBasename } from "@t3tools/shared/path";
import type { BotSelection } from "@t3tools/contracts";
import { homeLaunchSections } from "@t3tools/client-runtime/state/home-launch-approval";
import { T, useGT } from "gt-react";
import { FolderIcon, GitBranchIcon, ShieldIcon } from "lucide-react";
import { use, type ComponentProps } from "react";
import { useProjects } from "../../state/entities";
import { BotAvatar } from "../bots/BotAvatar";
import { useLaunchAccess } from "./useLaunchAccess";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { TimelineRowCtx } from "./timelineRowContext";

export function HomeLaunchApproval({
  prompt,
  source,
  actions,
}: {
  prompt: string;
  source: BotSelection;
  actions: ComponentProps<typeof ComposerPendingApprovalActions> | null;
}) {
  const gt = useGT();
  const { activeThreadEnvironmentId, threadRef } = use(TimelineRowCtx);
  const { bot, current } = useLaunchAccess(
    activeThreadEnvironmentId,
    source,
    threadRef?.threadId ?? null,
  );
  const projects = useProjects();
  const sections = homeLaunchSections(prompt, projects, activeThreadEnvironmentId);
  const showPath =
    sections &&
    projects.some(
      (project) =>
        project.environmentId === activeThreadEnvironmentId &&
        project.title === sections.project.title &&
        project.workspaceRoot !== sections.project.workspaceRoot,
    );
  return (
    <div
      role="group"
      aria-label={gt("Start project thread")}
      data-v2-item-type="approval_request"
      className="mt-2 flex w-full min-w-0 max-w-[24.375rem] flex-col gap-3 rounded-bubble rounded-bl-md bg-(--chat-tile) p-3 text-sm text-foreground wrap-anywhere sm:px-4.25 sm:py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-foreground/8 pb-2.5 text-muted-foreground">
        <span className="font-medium text-warning-foreground">
          <T>Needs approval</T>
        </span>
        {bot ? (
          <span className="flex min-w-0 items-center gap-1.5 rounded-lg bg-background px-2 py-1 font-medium text-foreground shadow-xs">
            <BotAvatar avatar={bot} size={20} />
            <bdi>{bot.name}</bdi>
          </span>
        ) : null}
      </div>
      <div data-approval-detail="complete" className="flex min-w-0 flex-col gap-2 select-text">
        <div
          role="region"
          aria-label={gt("Project and task")}
          tabIndex={0}
          className="flex max-h-44 min-w-0 items-start gap-2 overflow-auto rounded-sm whitespace-pre-wrap [scrollbar-width:thin] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {sections ? (
            <>
              <FolderIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 first-line:font-medium">
                <bdi>{sections.project.title}</bdi>
                <span className="mx-2 text-muted-foreground">/</span>
                <bdi>{sections.proposal}</bdi>
              </div>
            </>
          ) : (
            prompt
          )}
        </div>
        {sections ? (
          <div className="grid min-w-0 grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1 text-caption whitespace-pre-wrap text-foreground/80">
            <GitBranchIcon aria-hidden className="mt-0.5 size-3.5" />
            <bdi>{sections.workspace}</bdi>
            <ShieldIcon aria-hidden className="mt-0.5 size-3.5" />
            <bdi>{sections.limits}</bdi>
            <FolderIcon aria-hidden className="mt-0.5 size-3.5 text-muted-foreground" />
            <details
              key={sections.project.workspaceRoot}
              open={!!showPath}
              className="min-w-0 text-xs leading-4 text-muted-foreground"
            >
              <summary className="cursor-pointer rounded-sm select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                {gt("Project folder")} ·{" "}
                <bdi dir="ltr">{fileBasename(sections.project.workspaceRoot)}</bdi>
              </summary>
              <bdi dir="ltr" className="mt-1 block select-text">
                {sections.project.workspaceRoot}
              </bdi>
            </details>
          </div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap gap-2">
          <ComposerPendingApprovalActions
            {...actions}
            presentation="handoff"
            disabled={!current || !!actions.disabled}
          />
        </div>
      ) : null}
    </div>
  );
}
