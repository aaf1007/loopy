import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useEnvironmentScope } from "../../state/session";
import { toggleThreadSelected, useThreadPicked } from "./thread-selection";

/**
 * Covers a thread's row with a checkbox while the list is selecting. The row itself stays mounted
 * and keeps its element, so starting, toggling and ending a selection do not render it again.
 */
export function SelectableThreadRow({
  thread,
  children,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly children: ReactNode;
}) {
  const key = scopedThreadKey(thread.environmentId, thread.id);
  const picked = useThreadPicked(key);
  // Every bulk action changes the thread, so a row this connection can only read is not offered.
  const selectable = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const selecting = picked !== null;
  // A picked row that loses access can still be unpicked.
  const canToggle = selectable || picked === true;
  return (
    <View className="flex-row items-center">
      {selecting ? (
        <View className="w-9 items-end">
          {canToggle ? (
            <SymbolView
              name={picked ? "checkmark.circle.fill" : "circle"}
              size={22}
              tintColorClassName={picked ? "accent-primary" : "accent-icon-muted"}
            />
          ) : null}
        </View>
      ) : null}
      <View
        className={selecting && !selectable ? "min-w-0 flex-1 opacity-45" : "min-w-0 flex-1"}
        pointerEvents={selecting ? "none" : "auto"}
        accessibilityElementsHidden={selecting}
        importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
      >
        {children}
      </View>
      {selecting ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={thread.title}
          accessibilityState={{ checked: picked, disabled: !canToggle }}
          disabled={!canToggle}
          onPress={() => toggleThreadSelected(key)}
          className="absolute inset-0 active:bg-foreground/5"
        />
      ) : null}
    </View>
  );
}
