import { chatIdentity, projectBotChoices } from "@t3tools/client-runtime/bot-jobs";
import { botCharacter, mascotLayers } from "@t3tools/client-runtime/bot-mascots";
import {
  AuthOrchestrationOperateScope,
  supportsBotConnectors,
  type BotAssignment,
  type BotSelection,
  type BotSummary,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import type { ReactNode } from "react";
import { useGT } from "gt-react-native";
import { Image, Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";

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

export function useMobileChatBot(
  environmentId: EnvironmentId | null,
  selection: BotSelection | undefined,
): BotSummary | null {
  const { data, available, error } = useMobileBots(environmentId, !!selection);
  if (!selection || !available || error) return null;
  const identity = chatIdentity(data, selection.id);
  return identity && identity.membership?.leadId === selection.leadId ? identity : null;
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
  const mascot = botCharacter(bot);
  return (
    <View
      accessible
      accessibilityLabel={bot.name}
      accessibilityRole="image"
      style={{ width: size, height: size }}
    >
      {mascot ? (
        <Svg width={size} height={size} viewBox="0 0 16 16" fill="#fff">
          {mascotLayers(mascot).map((layer) => (
            <Path key={layer.d} {...layer} />
          ))}
        </Svg>
      ) : (
        <Image
          source={{ uri: bot.avatar }}
          style={{ width: size, height: size, borderRadius: size / 2 }}
        />
      )}
    </View>
  );
}

export function MobileAssignmentAvatar(props: {
  environmentId: EnvironmentId;
  assignment: BotAssignment;
  children: ReactNode;
}) {
  const { member, lead } = props.assignment;
  const bot = useMobileChatBot(
    props.environmentId,
    member && { id: member.id, leadId: lead.id, home: false },
  );
  return bot?.enabled && bot.revision === member?.revision ? (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <MobileBotAvatar bot={bot} size={22} />
    </View>
  ) : (
    props.children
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
  readonly projectId: ProjectId | null;
  readonly driver: string | undefined;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { bot: selection } = useComposerDraftSettings(props.draftKey);
  const { data, available, error } = useMobileBots(props.environmentId);
  const bots = projectBotChoices(data?.bots, props.projectId);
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
    selection &&
    (!available ||
      error ||
      (data && !bot) ||
      (bot?.enabled && !selection.home && !bots.includes(bot)))
      ? gt("Bot unavailable")
      : bot && !bot.enabled
        ? gt("This bot is disabled.")
        : selection?.connectorAccess === "none"
          ? null
          : bot?.needsReview
            ? gt("Review connector access")
            : bot?.toolCount && !supportsBotConnectors(props.driver)
              ? gt("Choose Codex or Claude Code to use this bot’s tools.")
              : null;
  if (selection?.home && !warning) return null;
  const button = (
    <Pressable
      disabled={props.disabled || selection?.home}
      className="min-h-[44px] max-w-full shrink flex-row items-center gap-1.5 rounded-xl px-2 active:bg-foreground/5 android:min-h-[48px]"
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
              bot: selected
                ? {
                    id: selected.id,
                    home: false,
                    ...(selected.kind === "coding" && { connectorAccess: "none" as const }),
                  }
                : undefined,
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
