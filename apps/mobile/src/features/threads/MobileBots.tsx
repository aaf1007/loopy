import {
  AuthOrchestrationOperateScope,
  BOT_OTTERS,
  supportsBotConnectors,
  type BotSelection,
  type BotSummary,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Image, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { useServerConfigs } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import {
  updateComposerDraftSettings,
  useComposerDraftSettings,
} from "../../state/use-composer-drafts";

export function useMobileBots(environmentId: EnvironmentId | null, enabled = true) {
  const configs = useServerConfigs();
  const config = environmentId === null ? undefined : configs.get(environmentId);
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const available = permitted && config?.environment.capabilities.bots === true;
  const query = useEnvironmentQuery(
    enabled && available && environmentId !== null
      ? serverEnvironment.botsSubscribe({ environmentId, input: {} })
      : null,
  );
  return { ...query, available, supportsHome: Boolean(config?.scratchWorkspaceRoot) };
}

/** The bot whose Home `selection` names, once the bot list has loaded. */
export function useMobileHomeBot(
  environmentId: EnvironmentId | null,
  selection: BotSelection | undefined,
): BotSummary | null {
  const { data } = useMobileBots(environmentId, selection?.home === true);
  if (!selection?.home) return null;
  return data?.bots.find((bot) => bot.id === selection.id) ?? null;
}

/** A Home draft's heading: the bot, and what its Home is for. */
export function MobileBotHomeHero({ bot }: { readonly bot: BotSummary }) {
  const gt = useGT();
  return (
    <View className="items-center gap-2 px-6" testID="new-task-hero">
      <MobileBotAvatar bot={bot} size={56} />
      <Text className="text-center text-2xl font-t3-medium tracking-tight text-foreground">
        {gt("{name} · Home", { name: bot.name })}
      </Text>
      <Text textRole="footnote" className="max-w-80 text-center text-foreground-muted">
        {gt("Your ongoing chat with {name}. Work it starts in a project shows under Projects.", {
          name: bot.name,
        })}
      </Text>
    </View>
  );
}

export function MobileBotAvatar({ bot, size }: { bot: BotSummary; size: number }) {
  const index = BOT_OTTERS.findIndex((name) => name === bot.avatar);
  const pair = index >= 4;
  return (
    <View
      accessible
      accessibilityLabel={bot.name}
      accessibilityRole="image"
      className="overflow-hidden rounded-full"
      style={{ width: size, height: size }}
    >
      <Image
        source={
          index === -1
            ? { uri: bot.avatar }
            : pair
              ? require("@t3tools/shared/assets/bot-pair.png")
              : require("@t3tools/shared/assets/bot-otters.png")
        }
        style={
          index === -1
            ? { width: size, height: size }
            : {
                width: size * 2,
                height: pair ? size : size * 2,
                left: index % 2 ? -size : 0,
                top: index === 2 || index === 3 ? -size : 0,
              }
        }
      />
    </View>
  );
}

export function MobileBotBadge(props: { environmentId: EnvironmentId; id: string; size: number }) {
  const { data } = useMobileBots(props.environmentId);
  const bot = data?.bots.find((candidate) => candidate.id === props.id);
  return bot ? (
    <MobileBotAvatar size={props.size} bot={bot} />
  ) : (
    <SymbolView name="bubble.left" size={props.size} tintColorClassName="accent-icon-muted" />
  );
}

export function MobileBotChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly draftKey: string;
  readonly driver: string | undefined;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { bot: selection } = useComposerDraftSettings(props.draftKey);
  const { data, available, error } = useMobileBots(props.environmentId);
  const bots = data?.bots.filter((bot) => bot.enabled) ?? [];
  const bot = data?.bots.find((candidate) => candidate.id === selection?.id);
  if (!selection && !bots.length) return null;
  const label = bot
    ? selection?.home
      ? gt("{name} · Home", { name: bot.name })
      : bot.name
    : selection
      ? gt("Bot unavailable")
      : gt("Choose bot");
  const warning =
    selection && (!available || error || (data && !bot))
      ? gt("Bot unavailable")
      : bot && !bot.enabled
        ? gt("This bot is disabled.")
        : bot?.needsReview
          ? gt("Review connector access")
          : bot?.toolCount && !supportsBotConnectors(props.driver)
            ? gt("Choose Codex or Claude Code to use this bot’s tools.")
            : null;
  const button = (
    <Pressable
      disabled={props.disabled || selection?.home}
      className="min-h-11 max-w-full shrink flex-row items-center gap-1.5 rounded-xl px-2 active:bg-foreground/5"
    >
      {bot ? (
        <MobileBotAvatar bot={bot} size={23} />
      ) : (
        <SymbolView name="bubble.left" size={17} tintColorClassName="accent-icon-muted" />
      )}
      <Text textRole="footnote" className="shrink font-t3-medium" numberOfLines={1}>
        {label}
      </Text>
      {!selection?.home ? (
        <SymbolView name="chevron.down" size={12} tintColorClassName="accent-icon-muted" />
      ) : null}
    </Pressable>
  );
  return (
    <View className="flex-row items-center gap-1">
      {selection?.home || props.disabled ? (
        button
      ) : (
        <Menu
          accessible
          accessibilityLabel={label}
          accessibilityRole="button"
          actions={[
            { id: "none", title: gt("No bot"), state: selection ? "off" : "on" },
            ...bots.map((item) => ({
              id: item.id,
              title: item.name,
              state: item.id === selection?.id ? ("on" as const) : ("off" as const),
            })),
          ]}
          onPressAction={({ nativeEvent }) => {
            const selected = bots.find((candidate) => candidate.id === nativeEvent.event);
            if (!selected && nativeEvent.event !== "none") return;
            updateComposerDraftSettings(props.draftKey, {
              bot: selected ? { id: selected.id, home: false } : undefined,
              ...(selected?.modelSelection ? { modelSelection: selected.modelSelection } : {}),
            });
          }}
        >
          {button}
        </Menu>
      )}
      {warning ? (
        <Text textRole="caption" className="flex-1 text-foreground-muted">
          {warning}
        </Text>
      ) : null}
    </View>
  );
}
