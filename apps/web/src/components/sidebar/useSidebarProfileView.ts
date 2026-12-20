import { useEffectEvent, useLayoutEffect, type RefObject } from "react";

import type { ProjectProfileView } from "../../projectProfileStorage";
import { useUiStateStore } from "../../uiStateStore";

const emptyExpansion: ProjectProfileView["expandedById"] = {};

export function useSidebarProfileExpansion(profileId: string | null) {
  const expandedById = useUiStateStore((store) =>
    profileId === null
      ? null
      : (store.projectProfileViews.get(profileId)?.expandedById ?? emptyExpansion),
  );
  if (profileId === null || expandedById === null) return null;
  return {
    expandedById,
    setExpanded: (key: string, expanded: boolean) => {
      const store = useUiStateStore.getState();
      const view = store.projectProfileViews.get(profileId);
      store.setProjectProfileView(profileId, {
        scrollTop: 0,
        ...view,
        expandedById: { ...view?.expandedById, [key]: expanded },
      });
    },
  };
}

function savePosition(viewport: HTMLElement, profileId: string | null): void {
  if (!viewport.clientHeight) return;
  const store = useUiStateStore.getState();
  const { top, left, width } = viewport.getBoundingClientRect();
  const scrollTop = Math.max(0, viewport.scrollTop);
  const row =
    scrollTop > 0
      ? document
          .elementFromPoint(left + width / 2, top + 8)
          ?.closest<HTMLElement>("[data-sidebar-row]")
      : null;
  const rowKey = row?.dataset.sidebarRow;
  store.setProjectProfileView(profileId, {
    expandedById: store.projectProfileViews.get(profileId)?.expandedById ?? emptyExpansion,
    scrollTop,
    ...(row && rowKey && viewport.contains(row)
      ? { anchor: { rowKey, offset: row.getBoundingClientRect().top - top } }
      : {}),
  });
}

export function useSidebarProfileScroll(input: {
  readonly content: RefObject<HTMLDivElement | null>;
  readonly profileId: string | null;
  readonly manual: boolean;
  readonly searching: boolean;
  readonly unavailable: boolean;
  readonly revealing: boolean;
}) {
  const { content, profileId, manual, searching, unavailable } = input;
  const enabled = useUiStateStore((store) => store.projectProfiles.length > 0);
  const revealing = useEffectEvent(() => input.revealing);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- save the outgoing DOM before a store switch replaces its rows, and restore the new list before paint
  useLayoutEffect(() => {
    const viewport = content.current?.closest<HTMLElement>("[data-slot=scroll-area-viewport]");
    if (!viewport || !enabled || manual) return;
    if (searching || unavailable) {
      viewport.scrollTop = 0;
      return;
    }
    if (!revealing()) {
      const view = useUiStateStore.getState().projectProfileViews.get(profileId);
      const anchor = view?.anchor;
      const row =
        anchor &&
        viewport.querySelector<HTMLElement>(`[data-sidebar-row="${CSS.escape(anchor.rowKey)}"]`);
      if (row && anchor) {
        viewport.scrollTop +=
          row.getBoundingClientRect().top - viewport.getBoundingClientRect().top - anchor.offset;
      } else if (view || profileId !== null) {
        viewport.scrollTop = view?.scrollTop ?? 0;
      }
    }
    const save = () => savePosition(viewport, profileId);
    const unsubscribe = useUiStateStore.subscribe((next, previous) => {
      if (
        next.activeProjectProfileId !== previous.activeProjectProfileId ||
        next.sidebarProjectScopeKeys !== previous.sidebarProjectScopeKeys
      )
        save();
    });
    window.addEventListener("pagehide", save);
    viewport.addEventListener("scrollend", save);
    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", save);
      viewport.removeEventListener("scrollend", save);
    };
  }, [content, enabled, manual, profileId, searching, unavailable]);
}
