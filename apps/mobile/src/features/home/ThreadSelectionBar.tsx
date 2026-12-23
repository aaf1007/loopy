import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { BackHandler, Platform, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { IconButton } from "../../components/ui/IconButton";
import { Menu } from "../../components/ui/Menu";
import { useNowMinuteMs } from "../../lib/clock";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import {
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
  type ThreadListV2ListItem,
} from "../threads/threadListV2";
import { endThreadSelection, useThreadSelection } from "./thread-selection";
import {
  bulkThreadTargets,
  useBulkThreadActions,
  type BulkThreadAction,
} from "./useBulkThreadActions";
import { useThreadListOverlayInsets } from "./useThreadListOverlayInsets";

/** Extra room at the end of a list, so its last row scrolls clear of the bar. */
export const THREAD_SELECTION_BAR_CLEARANCE = 72;

/** The way out of a selection, its count, and what can be done with it. */
export function ThreadSelectionBar(props: {
  /** The rows on the list now. A selected thread that a filter hides is neither counted nor changed. */
  readonly items: ReadonlyArray<ThreadListV2ListItem>;
  readonly visible: boolean;
}) {
  const selection = useThreadSelection();
  if (!props.visible || selection === null) return null;
  const threads = props.items.flatMap((item) =>
    item.type === "v2-thread" &&
    selection.has(scopedThreadKey(item.item.thread.environmentId, item.item.thread.id))
      ? [item.item.thread]
      : [],
  );
  return <SelectionBar threads={threads} />;
}

function SelectionBar({ threads }: { readonly threads: ReadonlyArray<EnvironmentThreadShell> }) {
  const gt = useGT();
  const m = useMessages();
  const overlayInsets = useThreadListOverlayInsets();
  const isTabActive = useWorkspaceTabs()?.isTabActive;
  const { settlementEnvironmentIds: loadedEnvironmentIds, snoozePresetsByEnvironmentId } =
    useAtomValue(threadListEnvironmentsAtom);
  const now = new Date(useNowMinuteMs()).toISOString();
  const runBulkAction = useBulkThreadActions();
  const [running, setRunning] = useState(false);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler so Android back ends the selection
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      // The list stays mounted behind another tab.
      if (isTabActive?.("threads") === false) return false;
      endThreadSelection();
      return true;
    });
    return () => subscription.remove();
  }, [isTabActive]);

  const targets = bulkThreadTargets(threads, { loadedEnvironmentIds, now });
  // Presets sync across environments, so the first selected thread's stand for all.
  const presetSettings = threads[0]
    ? snoozePresetsByEnvironmentId.get(threads[0].environmentId)
    : undefined;
  const snoozePresets = resolveThreadListV2SnoozePresets(
    { secondary: targets.snooze.length > 0 ? "snooze" : null, now, presets: presetSettings },
    m,
  );
  // An action that would change nothing is left out.
  const actions: MenuAction[] = [
    ...(targets.unpin.length > 0
      ? [
          {
            id: "unpin",
            title: gt("Unpin ({count})", { count: targets.unpin.length }),
            image: "pin.slash",
          },
        ]
      : []),
    ...(targets.settle.length > 0
      ? [
          {
            id: "settle",
            title: gt("Settle ({count})", { count: targets.settle.length }),
            image: "checkmark",
          },
        ]
      : []),
    ...(targets.snooze.length > 0
      ? [
          {
            id: "snooze",
            title: gt("Snooze ({count})", { count: targets.snooze.length }),
            image: "clock",
            subactions: [
              ...snoozePresets.map((preset) => ({
                id: `snooze:${preset.id}`,
                title: preset.label,
                subtitle: preset.whenLabel,
              })),
              { id: "snooze:custom", title: gt("Custom…", { $context: "custom snooze time" }) },
            ],
          },
        ]
      : []),
    ...(targets["regenerate-title"].length > 0
      ? [
          {
            id: "regenerate-title",
            title: gt("Regenerate titles ({count})", {
              count: targets["regenerate-title"].length,
            }),
            image: "arrow.clockwise",
          },
        ]
      : []),
    ...(targets.delete.length > 0
      ? [
          {
            id: "delete",
            title: gt("Delete ({count})", { count: targets.delete.length }),
            image: "trash",
            attributes: { destructive: true },
          },
        ]
      : []),
  ];

  const run = (action: BulkThreadAction) => {
    if (running) return;
    setRunning(true);
    void runBulkAction(
      action,
      new Set(threads.map((thread) => scopedThreadKey(thread.environmentId, thread.id))),
    ).finally(() => setRunning(false));
  };
  const handleAction = (event: string) => {
    if (event === "snooze:custom") return setCustomSnoozeOpen(true);
    if (
      event === "unpin" ||
      event === "settle" ||
      event === "regenerate-title" ||
      event === "delete"
    )
      return run({ type: event });
    const selected = resolveThreadListV2SnoozeMenuSelection({
      event,
      displayedPresets: snoozePresets,
      now: new Date(),
      presets: presetSettings,
    });
    if (selected._tag === "selected")
      run({ type: "snooze", snoozedUntil: selected.preset.snoozedUntil });
    else if (selected._tag === "expired")
      Dialog.alert(
        gt("Could not snooze thread"),
        gt("That snooze time has passed. Choose another time."),
      );
  };

  return (
    <View collapsable={false} className="absolute z-[100]" style={overlayInsets}>
      {customSnoozeOpen ? (
        <CustomSnoozeSheet
          onClose={() => setCustomSnoozeOpen(false)}
          onSnooze={(snoozedUntil) => run({ type: "snooze", snoozedUntil })}
        />
      ) : null}
      <GlassSurface
        className="p-1"
        style={{ borderRadius: Platform.OS === "ios" ? 28 : MOBILE_SHAPE.toast }}
      >
        <View className="min-h-12 flex-row items-center gap-1 pr-3">
          <IconButton
            accessibilityLabel={gt("Cancel selection")}
            icon="xmark"
            onPress={endThreadSelection}
          />
          <Text
            textRole="footnote"
            className="min-w-0 flex-1 font-t3-semibold"
            numberOfLines={1}
            accessibilityLiveRegion="polite"
          >
            {gt("{count, plural, one {{count} selected} other {{count} selected}}", {
              count: threads.length,
            })}
          </Text>
          {running ? (
            <AppActivityIndicator />
          ) : actions.length > 0 ? (
            <Menu
              title={gt("Actions")}
              actions={actions}
              onPressAction={({ nativeEvent }) => handleAction(nativeEvent.event)}
            >
              <Pressable accessibilityRole="button" accessibilityLabel={gt("Actions")} hitSlop={8}>
                <Chip label={gt("Actions")} trailingIcon="chevron.down" selected />
              </Pressable>
            </Menu>
          ) : null}
        </View>
      </GlassSurface>
    </View>
  );
}
