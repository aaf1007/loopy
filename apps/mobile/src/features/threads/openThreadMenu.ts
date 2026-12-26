import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import { isBotHome } from "@t3tools/contracts";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { msg } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { MessageResolver } from "../../i18n/messages";
import { threadCanArchive } from "../home/threadArchive";
import { getThreadListV2NewBranchMenuTitle } from "./thread-list-v2-row-appearance";
import { canMarkThreadUnread } from "./threadListV2";

export type OpenThreadMenuAction =
  | "find"
  | "new-thread-on-branch"
  | "pin"
  | "unpin"
  | "settle"
  | "unsettle"
  | "unsnooze"
  | `snooze:${string}`
  | "rename"
  | "regenerate-title"
  | "mark-unread"
  | "share-guest"
  | "turn-into-project"
  | "auto-settle:enabled"
  | "auto-settle:disabled"
  | "copy-path"
  | "copy-branch"
  | "copy-thread"
  | "copy-thread-id"
  | "archive"
  | "delete";

export interface OpenThreadMenuState {
  readonly thread: EnvironmentThreadShell;
  readonly canOperate: boolean;
  readonly canFind: boolean;
  /** The environment's server config has arrived, so its thread actions are known. */
  readonly configLoaded: boolean;
  readonly autoSettleOptOutSupported: boolean;
  readonly canShareWithGuest: boolean;
  readonly canTurnIntoProject: boolean;
  readonly snoozed: boolean;
  readonly canSnoozeNow: boolean;
  readonly snoozePresets: ReadonlyArray<SnoozePreset>;
  readonly workspacePath: string | null;
  readonly contextWindow: ContextWindowSnapshot | null;
}

function contextWindowItem(usage: ContextWindowSnapshot, resolve: MessageResolver): AppBarMenuItem {
  const used = formatTokens(usage.usedTokens);
  const known = usage.usedPercentage !== null && usage.maxTokens !== null;
  return {
    id: "context-window",
    title: known
      ? resolve(
          msg("Context: {used}% used", {
            used: Math.round(Math.max(0, Math.min(100, usage.usedPercentage))),
          }),
        )
      : resolve(msg("Context: {usedTokens} tokens used", { usedTokens: used })),
    subtitle: known
      ? resolve(
          msg("{used} / {budget} tokens", { used, budget: formatTokens(usage.maxTokens ?? 0) }),
        )
      : undefined,
    icon: "chart.bar.xaxis",
    disabled: true,
    onPress: () => {},
  };
}

/** The open thread's own menu: what its list row offers, in web's order. */
export function openThreadMenuItems(
  state: OpenThreadMenuState,
  onSelect: (action: OpenThreadMenuAction) => void,
  resolve: MessageResolver,
): ReadonlyArray<AppBarMenuItem> {
  const { thread } = state;
  const needsOperate = !state.canOperate;
  const running = !threadCanArchive(thread.runtime);
  // A bot's Home is not a list row, so it has no place to pin, settle, snooze or archive.
  const listed = !isBotHome(thread);
  const item = (
    id: OpenThreadMenuAction,
    title: string,
    icon: string | undefined,
    options: Partial<Extract<AppBarMenuItem, { onPress: () => void }>> = {},
  ): AppBarMenuItem => ({ id, title, icon, ...options, onPress: () => onSelect(id) });
  const section = (id: string, items: ReadonlyArray<AppBarMenuItem>): AppBarMenuItem[] =>
    items.length > 0 ? [{ id, inline: true, items }] : [];

  const settled = thread.settledOverride === "settled";
  const place: AppBarMenuItem[] = [
    ...(listed && thread.branch
      ? [
          item(
            "new-thread-on-branch",
            getThreadListV2NewBranchMenuTitle(thread.branch, resolve),
            "square.and.pencil",
          ),
        ]
      : []),
    ...(listed && state.configLoaded
      ? [
          thread.pinnedAt != null
            ? item(
                "unpin",
                resolve(msg("Unpin", { $context: "verb, thread action" })),
                "pin.slash",
                { disabled: needsOperate },
              )
            : item("pin", resolve(msg("Pin", { $context: "verb, thread action" })), "pin", {
                disabled: needsOperate,
              }),
          settled
            ? item(
                "unsettle",
                resolve(msg("Un-settle", { $context: "verb, thread action" })),
                "arrow.uturn.backward",
                { disabled: needsOperate },
              )
            : item(
                "settle",
                resolve(msg("Settle", { $context: "verb, thread action" })),
                "checkmark",
                { disabled: needsOperate },
              ),
          state.snoozed
            ? item("unsnooze", resolve(msg("Wake thread")), "clock", { disabled: needsOperate })
            : needsOperate || !state.canSnoozeNow
              ? item(
                  "snooze:custom",
                  resolve(msg("Snooze", { $context: "verb, thread action" })),
                  "clock",
                  { disabled: true },
                )
              : {
                  id: "snooze",
                  title: resolve(msg("Snooze", { $context: "verb, thread action" })),
                  icon: "clock",
                  items: [
                    ...state.snoozePresets.map((preset) =>
                      item(`snooze:${preset.id}`, preset.label, undefined, {
                        subtitle: preset.whenLabel,
                      }),
                    ),
                    item(
                      "snooze:custom",
                      resolve(msg("Custom…", { $context: "custom snooze time" })),
                      undefined,
                    ),
                  ],
                },
        ]
      : []),
  ];

  const regenerating = thread.titleRegeneration != null;
  const edit: AppBarMenuItem[] = [
    ...(listed
      ? [
          item(
            "rename",
            resolve(msg("Rename", { $context: "verb, thread action" })),
            "square.and.pencil",
            { disabled: needsOperate },
          ),
        ]
      : []),
    ...(listed && state.configLoaded
      ? [
          item(
            "regenerate-title",
            regenerating ? resolve(msg("Regenerating…")) : resolve(msg("Regenerate title")),
            "arrow.clockwise",
            { disabled: needsOperate || regenerating },
          ),
        ]
      : []),
    ...(canMarkThreadUnread(thread)
      ? [item("mark-unread", resolve(msg("Mark unread")), "envelope.badge")]
      : []),
    ...(state.canShareWithGuest
      ? [item("share-guest", resolve(msg("Share with guest")), "person.badge.plus")]
      : []),
    ...(listed && state.canTurnIntoProject
      ? [
          item("turn-into-project", resolve(msg("Turn into project")), "folder.badge.plus", {
            disabled: needsOperate || running,
          }),
        ]
      : []),
    ...(listed && state.autoSettleOptOutSupported
      ? [
          {
            id: "auto-settle",
            title: resolve(msg("Auto-settle behavior")),
            icon: "timer",
            items: [
              item("auto-settle:enabled", resolve(msg("Follow settings")), undefined, {
                selected: thread.autoSettleDisabledAt == null,
                disabled: needsOperate,
              }),
              item(
                "auto-settle:disabled",
                resolve(msg("Never", { $context: "never auto-settle this thread" })),
                undefined,
                { selected: thread.autoSettleDisabledAt != null, disabled: needsOperate },
              ),
            ],
          },
        ]
      : []),
    {
      id: "copy",
      title: resolve(msg("Copy", { $context: "verb" })),
      icon: "doc.on.doc",
      items: [
        ...(listed && state.workspacePath !== null
          ? [item("copy-path", resolve(msg("Copy path")), "folder")]
          : []),
        ...(listed && thread.branch
          ? [item("copy-branch", resolve(msg("Copy branch name")), "arrow.triangle.branch")]
          : []),
        item("copy-thread", resolve(msg("Copy thread")), "text.bubble"),
        item("copy-thread-id", resolve(msg("Copy thread ID")), "doc.on.doc"),
      ],
    },
  ];

  const remove: AppBarMenuItem[] = [
    ...(listed
      ? [
          item(
            "archive",
            resolve(msg("Archive", { $context: "verb, thread action" })),
            "archivebox",
            { disabled: needsOperate || running },
          ),
        ]
      : []),
    item("delete", resolve(msg("Delete", { $context: "verb, thread action" })), "trash", {
      destructive: true,
      disabled: needsOperate,
    }),
  ];

  return [
    ...section(
      "context",
      state.contextWindow === null ? [] : [contextWindowItem(state.contextWindow, resolve)],
    ),
    ...section(
      "find",
      state.canFind ? [item("find", resolve(msg("Find in thread")), "magnifyingglass")] : [],
    ),
    ...section("place", place),
    ...section("edit", edit),
    ...section("remove", remove),
  ];
}
