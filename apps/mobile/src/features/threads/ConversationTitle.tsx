import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { BotSummary } from "@t3tools/contracts";
import type { ReactElement } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import { useBarInset } from "../../components/ui/useBarInset";
import { useEnvironmentServerConfig } from "../../state/entities";
import { MobileBotAvatar } from "./MobileBots";

/** The bar's own buttons don't grow, and the name would cover the messages under it. */
const NAME_MAX_FONT_SCALE = 1.2;

export function useConversationProvider(thread: EnvironmentThreadShell) {
  const instanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  return useEnvironmentServerConfig(thread.environmentId)?.providers.find(
    (provider) => provider.instanceId === instanceId,
  );
}

/**
 * The agent's icon and the thread's name, or a Home's bot, hanging under the bar. Tapping them
 * opens the thread's menu. In the bar itself, its buttons leave no room for a centered title on
 * most iPhones.
 */
export function ConversationName(props: {
  readonly picker: {
    agent: BotSummary;
    project: string;
    task: string;
    label: string;
    open: () => void;
  } | null;
  readonly provider: ReturnType<typeof useConversationProvider>;
  readonly bot: BotSummary | null;
  readonly name: string;
  readonly title: string;
  readonly status: string | null;
  readonly detail: string;
  readonly menu: AppBarMenu | null;
}) {
  const barInset = useBarInset();
  const items = props.menu?.items ?? [];
  const withMenu = (target: ReactElement) =>
    props.menu ? (
      <Menu
        title={props.detail || undefined}
        actions={menuActionsFromAppBarItems(items)}
        onPressAction={({ nativeEvent }) => findAppBarMenuItem(items, nativeEvent.event)?.onPress()}
      >
        {target}
      </Menu>
    ) : (
      target
    );
  const picker = props.picker;
  if (picker) {
    return (
      <View
        pointerEvents="box-none"
        className="absolute inset-x-10 z-20 items-center"
        style={{ top: barInset - 3 }}
      >
        <View className="max-w-full flex-row items-center rounded-full bg-card px-1">
          {withMenu(
            <View
              className="min-h-[44px] flex-row items-center gap-1.5 pl-2 pr-1"
              accessible
              accessibilityRole={props.menu ? "button" : "header"}
              accessibilityLabel={[picker.agent.name, props.menu?.title, props.detail]
                .filter(Boolean)
                .join(", ")}
            >
              <MobileBotAvatar bot={picker.agent} size={22} />
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={NAME_MAX_FONT_SCALE}
                className="max-w-[82px] font-t3-medium text-sm"
              >
                {picker.agent.name}
              </Text>
              {props.menu && (
                <SymbolView
                  name="chevron.right"
                  size={10}
                  tintColorClassName="accent-foreground-muted"
                />
              )}
            </View>,
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[picker.label, props.status].filter(Boolean).join(", ")}
            className="min-h-[44px] min-w-[44px] shrink flex-row items-center gap-1.5 pl-1 pr-2 active:opacity-60"
            onPress={picker.open}
          >
            <View className="max-w-40 shrink">
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={NAME_MAX_FONT_SCALE}
                className="text-[11px] text-foreground-muted"
              >
                {picker.project}
              </Text>
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={NAME_MAX_FONT_SCALE}
                className="text-[13px] text-foreground"
              >
                {props.status || picker.task}
              </Text>
            </View>
            <SymbolView
              name="chevron.down"
              size={11}
              tintColorClassName="accent-foreground-muted"
            />
          </Pressable>
        </View>
      </View>
    );
  }
  const name = (
    <View
      accessible
      accessibilityRole={props.menu ? "button" : "header"}
      accessibilityLabel={[props.title, props.status, props.detail].filter(Boolean).join(", ")}
      className="px-3 pb-2"
    >
      <GlassSurface chrome="none" style={{ borderRadius: 14 }}>
        <View className="items-center px-3 py-1">
          <View className="flex-row items-center gap-1.5">
            {props.bot ? (
              <MobileBotAvatar bot={props.bot} size={18} />
            ) : (
              <ProviderIcon
                iconUrl={props.provider?.iconUrl}
                provider={props.provider?.driver}
                size={16}
              />
            )}
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={NAME_MAX_FONT_SCALE}
              className="shrink text-sm font-t3-medium text-foreground"
            >
              {props.name}
            </Text>
            {props.menu ? (
              <SymbolView
                name="chevron.right"
                size={9}
                tintColorClassName="accent-foreground-muted"
              />
            ) : null}
          </View>
          {props.status ? (
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={NAME_MAX_FONT_SCALE}
              className="text-xs text-foreground-muted"
            >
              {props.status}
            </Text>
          ) : null}
        </View>
      </GlassSurface>
    </View>
  );
  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-x-16 z-20 items-center"
      style={{ top: barInset - 4 }}
    >
      {withMenu(name)}
    </View>
  );
}
