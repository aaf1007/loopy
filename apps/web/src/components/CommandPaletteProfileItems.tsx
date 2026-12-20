import { useGT } from "gt-react";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, HistoryIcon, LayersIcon } from "lucide-react";

import { dispatchCommandPalette } from "../commandPaletteStore";
import { cycleProjectProfile } from "../shortcuts/projectProfileCommands";
import { useUiStateStore } from "../uiStateStore";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";

export function useCommandPaletteProfileItems() {
  const gt = useGT();
  const profiles = useUiStateStore((state) => state.projectProfiles);
  const recent = useUiStateStore((state) => state.recentProjectProfileIds);
  const active = useUiStateStore((state) =>
    state.sidebarProjectScopeKeys.length ? undefined : state.activeProjectProfileId,
  );
  const dispatch = useUiStateStore((state) => state.dispatchProjectProfile);
  const items = new Map<string | null, CommandPaletteActionItem>();
  for (const profile of [null, ...profiles]) {
    const id = profile?.id ?? null;
    const title = profile?.name ?? gt("All projects");
    items.set(id, {
      kind: "action",
      value: id === null ? "profile:all" : `profile:id:${id}`,
      title,
      icon: <LayersIcon className={ITEM_ICON_CLASS} />,
      checked: id === active,
      titleTrailingContent: id === active ? <CheckIcon className={ITEM_ICON_CLASS} /> : null,
      searchTerms: [title],
      run: async () => dispatch({ type: "select", id }),
    });
  }
  const recentIds = new Set([...recent, ...items.keys()]);
  if (active !== undefined) {
    recentIds.delete(active);
    recentIds.add(active);
  }
  const recentGroup = {
    value: "recent-profiles",
    label: gt("Recent profiles"),
    items: [...recentIds].flatMap((id) => items.get(id) ?? []),
  };
  const switchGroup = {
    value: "project-profiles",
    label: gt("Switch profile"),
    items: [...items.values()],
  };
  const actions: Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> = [
    {
      kind: "submenu",
      title: switchGroup.label,
      value: "action:switch-profile",
      icon: <LayersIcon className={ITEM_ICON_CLASS} />,
      addonIcon: <LayersIcon className={ADDON_ICON_CLASS} />,
      shortcutCommand: "projectProfile.switch",
      searchTerms: ["switch profile"],
      groups: [switchGroup],
    },
    {
      kind: "action",
      title: recentGroup.label,
      value: "action:recent-profiles",
      icon: <HistoryIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "projectProfile.recent",
      searchTerms: ["recent profiles"],
      keepOpen: true,
      run: async () => dispatchCommandPalette({ _tag: "OpenProjectProfiles", recent: true }),
    },
    {
      kind: "action",
      title: gt("Next profile"),
      value: "action:next-profile",
      icon: <ArrowRightIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "projectProfile.next",
      searchTerms: ["next profile"],
      run: async () => cycleProjectProfile("next"),
    },
    {
      kind: "action",
      title: gt("Previous profile"),
      value: "action:previous-profile",
      icon: <ArrowLeftIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "projectProfile.previous",
      searchTerms: ["previous profile"],
      run: async () => cycleProjectProfile("previous"),
    },
  ];
  return { actions: profiles.length ? actions : [], switchGroup, recentGroup };
}
