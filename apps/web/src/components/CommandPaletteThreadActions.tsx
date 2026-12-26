import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  type ContextMenuItem,
  type KeybindingCommand,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import {
  ArchiveIcon,
  CheckIcon,
  CircleCheckIcon,
  ClockIcon,
  CopyIcon,
  FolderIcon,
  FolderPlusIcon,
  GitBranchIcon,
  HashIcon,
  type LucideIcon,
  MailOpenIcon,
  MessageSquareIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  RefreshCwIcon,
  TimerIcon,
  Trash2Icon,
} from "lucide-react";

import { useThreadActionMenu } from "../hooks/useThreadActionMenu";
import { useEnvironmentScope } from "../state/session";
import { useThreadTitleRename } from "../threadTitleEditor";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";
import { threadActionRequiresOperate, type ThreadActionMenuId } from "./threadActionMenu.logic";

const ICONS: Record<string, LucideIcon> = {
  archive: ArchiveIcon,
  "circle-check": CircleCheckIcon,
  clock: ClockIcon,
  copy: CopyIcon,
  folder: FolderIcon,
  "folder-plus": FolderPlusIcon,
  "git-branch": GitBranchIcon,
  hash: HashIcon,
  "mail-open": MailOpenIcon,
  "message-square": MessageSquareIcon,
  "message-square-plus": MessageSquarePlusIcon,
  pencil: PencilIcon,
  pin: PinIcon,
  "pin-off": PinOffIcon,
  "refresh-cw": RefreshCwIcon,
  timer: TimerIcon,
  trash: Trash2Icon,
};

const SHORTCUTS: Partial<Record<ThreadActionMenuId, KeybindingCommand>> = {
  settle: "thread.settle",
  unsettle: "thread.settle",
  pin: "thread.pin",
  unpin: "thread.pin",
  "regenerate-title": "thread.regenerateTitle",
};

/**
 * The open thread's menu actions (settle, pin, snooze, archive...) as palette rows. The palette has
 * its own rows for Find, Share with guest and Project settings, so those are left out.
 */
export function useCommandPaletteThreadActions(input: {
  readonly thread: EnvironmentThreadShell | null;
  readonly projectCwd: string | null;
}): Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> {
  const { thread, projectCwd } = input;
  const messages = useMessages();
  const threadRef = thread ? scopeThreadRef(thread.environmentId, thread.id) : null;
  const canOperate = useEnvironmentScope(
    thread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const { readMenu } = useThreadActionMenu({
    threadRef,
    projectCwd,
    onStartRename: useThreadTitleRename(threadRef ? scopedThreadKey(threadRef) : null),
    canShareWithGuest: false,
  });
  const menu = readMenu(thread, canOperate, messages);
  if (!menu) return [];

  const toPaletteItem = (
    item: ContextMenuItem<ThreadActionMenuId>,
    searchTerms: ReadonlyArray<string>,
  ): CommandPaletteActionItem | CommandPaletteSubmenuItem | null => {
    if (item.id === "project-settings") return null;
    if (!canOperate && threadActionRequiresOperate(item.id)) return null;
    const Icon = item.icon ? ICONS[item.icon] : undefined;
    const shared = {
      value: `thread-action:${item.id}`,
      searchTerms,
      title: item.label,
      icon: Icon ? <Icon className={ITEM_ICON_CLASS} /> : null,
      ...(item.detail ? { description: item.detail } : {}),
      // Its label names no object outside the thread's own menu.
      ...(item.id === "delete" ? { description: thread?.title } : {}),
      ...(item.disabled ? { disabled: true } : {}),
    };
    if (item.children) {
      // Palette search lists children directly, so they inherit the parent's disabled state.
      const children = item.children.flatMap(
        (child) => toPaletteItem(item.disabled ? { ...child, disabled: true } : child, []) ?? [],
      );
      if (children.length === 0) return null;
      return {
        ...shared,
        kind: "submenu",
        addonIcon: Icon ? <Icon className={ADDON_ICON_CLASS} /> : null,
        groups: [{ value: shared.value, label: item.label, items: children }],
      };
    }
    const shortcutCommand = SHORTCUTS[item.id];
    return {
      ...shared,
      kind: "action",
      ...(shortcutCommand ? { shortcutCommand } : {}),
      ...(item.checked !== undefined ? { checked: item.checked } : {}),
      ...(item.checked
        ? {
            titleTrailingContent: (
              <CheckIcon className="ms-auto size-4 shrink-0 text-muted-foreground/70" />
            ),
          }
        : {}),
      run: () => menu.run(item.id),
    };
  };

  // Not every label names its object, so "snooze thread" and "delete thread" match too.
  return menu.items.flatMap((item) => toPaletteItem(item, ["thread"]) ?? []);
}
