import type { LegendListRef } from "@legendapp/list/react-native";
import type { InlineSkill } from "@t3tools/shared/inlineSkills";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { formatThreadFindCount } from "@t3tools/client-runtime/state/thread-find";
import { useGT } from "gt-react-native";
import { useEffect, useRef, type RefObject } from "react";
import { Pressable, View, type TextInputInstance } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SearchField } from "../../components/ui/SearchField";
import { useHardwareBack } from "../../lib/backHandler";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { threadFindEntryId, type ThreadFeedEntry } from "../../lib/threadActivity";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import type { ThreadFeedHistoryControls } from "./thread-feed-history";
import { closeThreadFind, THREAD_FIND_BAR_HEIGHT } from "./threadFind";
import { requestThreadMessageJump } from "./threadMessageJump";
import { useThreadFind } from "./useThreadFind";

export function ThreadFindBar(props: {
  readonly thread: ScopedThreadRef;
  readonly progressive: boolean;
  readonly skills: ReadonlyArray<InlineSkill>;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly historyControls: ThreadFeedHistoryControls | undefined;
  readonly focusRequestId: number;
  readonly top: number;
  readonly sideInsets: { readonly left: number; readonly right: number };
  readonly onInputFocusChange: (focused: boolean) => void;
}) {
  const gt = useGT();
  const inputRef = useRef<TextInputInstance>(null);
  const { listRef } = props;
  const find = useThreadFind({
    thread: props.thread,
    progressive: props.progressive,
    skills: props.skills,
    content: props.feed,
    readStart: () => {
      const state = listRef.current?.getState();
      const rows: ReadonlyArray<ThreadFeedEntry> = state?.data ?? [];
      const ids = rows.slice(state?.start ?? 0).map(threadFindEntryId);
      const entryId = ids.find((id) => id !== null);
      return entryId == null ? undefined : { entryId, occurrence: 0 };
    },
  });
  const threadKey = scopedThreadKey(props.thread.environmentId, props.thread.threadId);
  const close = () => closeThreadFind(threadKey);
  useHardwareBack(true, () => {
    close();
    return true;
  });
  useHardwareKeyboardCommand("paletteDismiss", close);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the native field when find is opened again
  useEffect(() => {
    inputRef.current?.focus();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each open bumps the request id, so a field that lost focus takes it back.
  }, [props.focusRequestId]);

  const historyError = props.historyControls?.error ?? null;
  const matchNotLoaded =
    find.entryId !== null &&
    historyError !== null &&
    !props.feed.some((entry) => threadFindEntryId(entry) === find.entryId);
  const failure =
    find.status === "error"
      ? { message: gt("Search failed"), retry: find.retry }
      : matchNotLoaded
        ? {
            message: historyError,
            retry: () => {
              if (find.entryId !== null) requestThreadMessageJump(threadKey, find.entryId);
            },
          }
        : null;
  const label =
    find.query.trim().length === 0 || find.status === "error"
      ? ""
      : find.status === "loading"
        ? gt("Searching…")
        : find.counting
          ? "1/…"
          : formatThreadFindCount(find.activeIndex, find.count);
  const stepDisabled = find.count === 0 || find.counting || find.status !== null;

  return (
    <View
      pointerEvents="box-none"
      className="absolute z-40 px-3"
      style={{ top: props.top, left: props.sideInsets.left, right: props.sideInsets.right }}
    >
      <GlassSurface
        className="w-full max-w-xl self-end px-2"
        style={{ minHeight: THREAD_FIND_BAR_HEIGHT }}
      >
        <View className="flex-row items-center" style={{ minHeight: THREAD_FIND_BAR_HEIGHT }}>
          <SearchField
            inputRef={inputRef}
            accessibilityLabel={gt("Find in thread")}
            clearAccessibilityLabel={gt("Clear search")}
            placeholder={gt("Find in thread")}
            value={find.query}
            onChangeText={find.onQueryChange}
            inputProps={{
              maxLength: 200,
              submitBehavior: "submit",
              onSubmitEditing: () => find.step(1),
              onFocus: () => props.onInputFocusChange(true),
              onBlur: () => props.onInputFocusChange(false),
            }}
          />
          {label ? (
            <Text
              accessibilityLiveRegion="polite"
              className="min-w-10 pl-2 text-center text-xs tabular-nums text-foreground-muted"
            >
              {label}
            </Text>
          ) : null}
          <FindButton
            icon="chevron.up"
            label={gt("Previous match")}
            disabled={stepDisabled}
            onPress={() => find.step(-1)}
          />
          <FindButton
            icon="chevron.down"
            label={gt("Next match")}
            disabled={stepDisabled}
            onPress={() => find.step(1)}
          />
          <FindButton icon="xmark" label={gt("Close find")} onPress={close} />
        </View>
        {failure ? (
          <View className="flex-row items-center gap-3 px-2 pb-2">
            <Text accessibilityRole="alert" className="min-w-0 flex-1 text-sm text-foreground">
              {failure.message}
            </Text>
            <Pressable
              accessibilityRole="button"
              className="min-h-11 justify-center px-2"
              onPress={failure.retry}
            >
              <Text className="font-t3-medium text-sm text-primary">{gt("Retry")}</Text>
            </Pressable>
          </View>
        ) : null}
      </GlassSurface>
    </View>
  );
}

function FindButton(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="h-11 w-10 items-center justify-center"
    >
      <SymbolView
        name={props.icon}
        size={18}
        tintColorClassName={props.disabled ? "accent-icon-subtle" : "accent-foreground"}
      />
    </Pressable>
  );
}
