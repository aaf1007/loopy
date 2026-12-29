import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { BotSummary } from "@t3tools/contracts";
import { View } from "react-native";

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
  readonly provider: ReturnType<typeof useConversationProvider>;
  readonly homeBot: BotSummary | null;
  readonly title: string;
  readonly status: string | null;
  readonly detail: string;
  readonly menu: AppBarMenu | null;
}) {
  const barInset = useBarInset();
  const items = props.menu?.items ?? [];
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
            {props.homeBot ? (
              <MobileBotAvatar bot={props.homeBot} size={18} />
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
              {props.homeBot?.name ?? props.title}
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
      {props.menu ? (
        <Menu
          title={props.detail || undefined}
          actions={menuActionsFromAppBarItems(items)}
          onPressAction={({ nativeEvent }) =>
            findAppBarMenuItem(items, nativeEvent.event)?.onPress()
          }
        >
          {name}
        </Menu>
      ) : (
        name
      )}
    </View>
  );
}
