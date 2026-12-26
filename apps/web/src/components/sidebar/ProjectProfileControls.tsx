import { useAtom } from "@effect/atom-react";
import {
  pickableProjectGroups,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  projectSelection,
  type ProjectProfile,
} from "@t3tools/client-runtime/state/project-profiles";
import { useGT } from "gt-react";
import { LayersIcon, PlusIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { observeResize } from "../../lib/observeResize";
import { cn } from "../../lib/utils";
import {
  createSidebarProjectScopeResolver,
  resolveSidebarProjectScopeKeys,
} from "../../sidebarProjectGrouping";
import { useProjects } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import { Dialog, DialogPopup } from "../ui/dialog";
import { SharedTooltipProvider, SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { ProjectActivitySummary } from "./projectActivity.logic";
import { ProjectProfileEditor } from "./ProjectProfileEditor";
import {
  openProjectProfileEditor,
  projectProfileEditorAtom,
  type ProjectProfileEditorRequest,
} from "./projectProfileEditorState";
import { profileIcons, profileIconKey } from "./projectProfileIcons";
import { ProjectProfileMenu } from "./ProjectProfileMenu";
import { useProjectActivitySelector } from "./useProjectActivitySelector";

export function ProjectProfileControls() {
  const profiles = useUiStateStore((state) => state.projectProfiles);
  const [editor, setEditor] = useAtom(projectProfileEditorAtom);
  if (!profiles.length && !editor) return null;

  return <ProfileViews profiles={profiles} editor={editor} onClose={() => setEditor(null)} />;
}

function ProfileViews({
  profiles,
  editor,
  onClose,
}: {
  profiles: readonly ProjectProfile[];
  editor: ProjectProfileEditorRequest | null;
  onClose: () => void;
}) {
  const groups = useSidebarProjectGroups();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const projects = useProjects();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const resolve = createSidebarProjectScopeResolver({
    groups,
    projects,
    settings,
    connectedEnvironmentIds,
    canClearMissingScope: false,
  });

  return (
    <>
      {profiles.length ? <ProjectProfileSwitcher profiles={profiles} resolve={resolve} /> : null}
      <Dialog
        open={!!editor}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogPopup>
          {editor ? (
            <ProjectProfileEditor
              profile={"profile" in editor ? editor.profile : undefined}
              profiles={profiles}
              groups={pickableProjectGroups(groups)}
              initialKeys={resolveSidebarProjectScopeKeys({
                groups,
                settings,
                keys: "profile" in editor ? editor.profile.projectKeys : (editor.projectKeys ?? []),
              })}
              onClose={onClose}
            />
          ) : null}
        </DialogPopup>
      </Dialog>
    </>
  );
}

function ProjectProfileSwitcher({
  profiles,
  resolve,
}: {
  profiles: readonly ProjectProfile[];
  resolve: ReturnType<typeof createSidebarProjectScopeResolver>;
}) {
  const gt = useGT();
  const dispatch = useUiStateStore((state) => state.dispatchProjectProfile);
  const activeProjectProfileId = useUiStateStore((state) => state.activeProjectProfileId);
  const sidebarProjectScopeKeys = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  const selected = projectSelection({
    projectProfiles: profiles,
    activeProjectProfileId,
    sidebarProjectScopeKeys,
  });
  const activity = useProjectActivitySelector();
  function activityLabel({ counts, indicator }: ProjectActivitySummary) {
    switch (indicator) {
      case "attention":
        return counts.approval ? gt("Waiting for approval") : gt("Needs your attention");
      case "failed":
        return gt("Failed");
      case "working":
        return gt("Working");
      case "unread":
        return gt("Unread activity");
      case null:
        return null;
    }
  }
  const all = activity(null);
  const items = profiles.map((profile) => {
    const summary = activity(resolve({ kind: "profile", profile }).projectRefs);
    return { profile, indicator: summary.indicator, status: activityLabel(summary) };
  });
  const allLabel = gt("All projects");
  const newLabel = gt("New project profile");
  const menuLabel = gt("Project profiles");
  const select = (id: string | null) => dispatch({ type: "select", id });
  const activeIndex = profiles.findIndex((profile) => profile.id === activeProjectProfileId);
  const strip = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- selection can also change via shortcuts, and resizing can clip the active button
  useLayoutEffect(() => {
    const container = strip.current;
    if (!container || activeIndex < 0) return;
    const reveal = () =>
      container.children.item(activeIndex)?.scrollIntoView({ inline: "nearest", block: "nearest" });
    reveal();
    return observeResize(container, reveal);
  }, [activeIndex]);

  return (
    <SharedTooltipProvider>
      <div
        role="group"
        aria-label={menuLabel}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
          );
          const index = buttons.findIndex((button) => button === event.target);
          if (index < 0) return;
          event.preventDefault();
          event.stopPropagation();
          const forward =
            (event.key === "ArrowRight") !==
            (getComputedStyle(event.currentTarget).direction === "rtl");
          const next = buttons[(index + (forward ? 1 : -1) + buttons.length) % buttons.length]!;
          next.focus();
          next.click();
        }}
        className="relative flex min-w-0 items-center justify-center [--profile-size:--spacing(7)] @min-[11rem]/footer:[--profile-size:--spacing(8)] pointer-coarse:@min-[12rem]/footer:[--profile-size:--spacing(10)]"
      >
        <ProfileButton
          label={allLabel}
          profile={null}
          active={selected.kind === "all"}
          status={activityLabel(all)}
          indicator={all.indicator}
          onSelect={() => select(null)}
        />
        <div className="min-w-0">
          <div
            ref={strip}
            className="flex min-w-(--profile-size) max-w-[round(down,100%,var(--profile-size))] snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
          >
            {items.map(({ profile, indicator, status }) => (
              <ProfileButton
                key={profile.id}
                label={profile.name}
                profile={profile}
                active={profile.id === activeProjectProfileId}
                status={status}
                indicator={indicator}
                onSelect={() => select(profile.id)}
              />
            ))}
          </div>
        </div>
        <SharedTooltipTrigger
          label={newLabel}
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={newLabel}
              onClick={() => openProjectProfileEditor()}
            />
          }
        >
          <PlusIcon />
        </SharedTooltipTrigger>
        <div className="shrink-0">
          <ProjectProfileMenu items={items} activeId={activeProjectProfileId} onSelect={select} />
        </div>
        <ProfileAnnouncement
          name={
            selected.kind === "profile"
              ? selected.profile.name
              : selected.kind === "all"
                ? allLabel
                : null
          }
        />
      </div>
    </SharedTooltipProvider>
  );
}

function ProfileButton({
  label,
  profile,
  active,
  status,
  indicator,
  onSelect,
}: {
  label: string;
  profile: ProjectProfile | null;
  active: boolean;
  status: string | null;
  indicator: ProjectActivitySummary["indicator"];
  onSelect: () => void;
}) {
  const Icon = profile ? profileIcons[profileIconKey(profile)].Icon : LayersIcon;
  return (
    <SharedTooltipTrigger
      label={
        status ? (
          <>
            {label} · {status}
          </>
        ) : (
          label
        )
      }
      render={
        <button
          type="button"
          aria-label={label}
          aria-description={status ?? undefined}
          aria-pressed={active}
          className="grid size-(--profile-size) shrink-0 snap-start cursor-pointer place-items-center rounded-full outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset "
          onClick={onSelect}
        />
      }
    >
      <span
        aria-hidden
        className={cn(
          "relative grid size-5 place-items-center",
          active ? "text-sidebar-foreground" : "text-muted-foreground",
        )}
      >
        <Icon className="size-4" strokeWidth={1.75} />
        {active ? <span className="absolute -bottom-1 size-1 rounded-full bg-current" /> : null}
        {indicator ? (
          <span
            className={cn(
              "absolute -top-1 -right-1 grid place-items-center rounded-full ring-2 ring-sidebar",
              indicator === "attention" &&
                "size-2.5 bg-warning text-3xs leading-none font-bold text-black",
              indicator === "failed" && "size-2 bg-error",
              indicator === "unread" && "size-2 bg-info",
              indicator === "working" && "size-2.5 border-2 border-dashed border-info bg-sidebar",
            )}
          >
            {indicator === "attention" ? "!" : null}
          </span>
        ) : null}
      </span>
    </SharedTooltipTrigger>
  );
}

function ProfileAnnouncement({ name }: { name: string | null }) {
  const [previous, setPrevious] = useState(name);
  const [changed, setChanged] = useState(false);
  if (previous !== name) {
    setPrevious(name);
    setChanged(true);
  }
  return (
    <div
      role="status"
      className="pointer-events-none absolute inset-x-0 bottom-full z-10 mb-1 flex justify-center"
    >
      {changed && name ? (
        <span
          key={name}
          className="truncate rounded-full border bg-popover px-2.5 py-1 text-xs font-medium text-popover-foreground opacity-0 shadow-sm transition-opacity delay-700 duration-150 motion-reduce:duration-0 starting:opacity-100"
        >
          {name}
        </span>
      ) : null}
    </div>
  );
}
