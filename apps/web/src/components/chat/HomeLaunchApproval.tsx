import { homeLaunchSections } from "@t3tools/client-runtime/state/home-launch-approval";
import { T, useGT } from "gt-react";
import { FolderIcon, GitBranchIcon, ShieldIcon } from "lucide-react";
import { use, type ReactNode } from "react";
import { useProjects } from "../../state/entities";
import { BotAvatar } from "../bots/BotAvatar";
import { useBots } from "../bots/useBots";
import { TimelineRowCtx } from "./timelineRowContext";

export function HomeLaunchApproval({ prompt, children }: { prompt: string; children: ReactNode }) {
  const gt = useGT();
  const { activeThreadEnvironmentId, threadRef } = use(TimelineRowCtx);
  const { data } = useBots(activeThreadEnvironmentId);
  const bot = data?.bots.find((candidate) => candidate.homeThreadId === threadRef?.threadId);
  const sections = homeLaunchSections(prompt, useProjects(), activeThreadEnvironmentId);
  return (
    <div
      role="group"
      aria-label={gt("Start project thread")}
      data-v2-item-type="approval_request"
      className="mt-2 flex w-full min-w-0 max-w-[24.375rem] flex-col gap-3 rounded-bubble bg-(--conversation-bubble) p-3 text-sm text-foreground wrap-anywhere sm:px-4.25 sm:py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-foreground/8 pb-2.5 text-muted-foreground">
        {bot ? (
          <>
            <span>
              <T>Requested by</T>
            </span>
            <span className="flex min-w-0 items-center gap-1.5 rounded-lg bg-background px-2 py-1 font-medium text-foreground shadow-xs">
              <BotAvatar avatar={bot.avatar} size={20} />
              <bdi>{bot.name}</bdi>
            </span>
          </>
        ) : (
          <T>Waiting for approval</T>
        )}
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
            <bdi dir="ltr" className="text-xs leading-4 text-muted-foreground">
              {sections.project.workspaceRoot}
            </bdi>
          </div>
        ) : null}
      </div>
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </div>
  );
}
