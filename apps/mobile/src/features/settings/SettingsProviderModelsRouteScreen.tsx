import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  groupModelsForDisplay,
  modelListGroup,
  type ModelListGroup,
  moveModelInGroup,
  withUnreportedFavorites,
} from "@t3tools/client-runtime/model-ordering";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  isManagedSettingPath,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { use, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import type { AppBarSearch } from "../../components/ui/AppBar.types";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { READABLE_WIDTH_STYLE } from "../../components/ui/listMetrics";
import {
  ScreenScrollViewBottomInset,
  ScreenScrollViewSurface,
} from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useSearchToolbarInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { type EnvironmentPresentation, useEnvironments } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { SettingsScreen } from "./components/SettingsScreen";
import { useModelPreferences } from "./useModelPreferences";

const SEARCH_THRESHOLD = 8;

type ModelListItem =
  | { readonly kind: "group"; readonly key: string; readonly label: string }
  | {
      readonly kind: "model";
      readonly key: string;
      readonly model: ServerProviderModel;
      readonly group: ModelListGroup;
      readonly isFirst: boolean;
      readonly isLast: boolean;
    };

export function SettingsProviderModelsRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
}>) {
  const gt = useGT();
  const { environmentId, instanceId } = route.params;
  const { environments } = useEnvironments();
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  const provider = useAtomValue(environmentPresentations.providersByEnvironmentAtom)
    .get(environmentId)
    ?.find((entry) => entry.instanceId === instanceId);
  const [query, setQuery] = useState("");
  const search =
    provider && provider.models.length > SEARCH_THRESHOLD
      ? {
          value: query,
          onChangeText: setQuery,
          placeholder: gt("Filter models"),
          clearAccessibilityLabel: gt("Clear model search"),
        }
      : undefined;
  return (
    <SettingsScreen
      title={provider ? resolveProviderInstanceDisplayName(provider) : gt("Models")}
      search={search}
    >
      {environment && provider ? (
        <ProviderModelList environment={environment} provider={provider} search={search} />
      ) : (
        <Text className="px-7 pt-4 text-base text-foreground-muted">
          {gt("Connect this environment to manage it.")}
        </Text>
      )}
    </SettingsScreen>
  );
}

function ProviderModelList({
  environment,
  provider,
  search,
}: {
  readonly environment: EnvironmentPresentation;
  readonly provider: ServerProvider;
  readonly search: AppBarSearch | undefined;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const dockInset = use(ScreenScrollViewBottomInset);
  const surface = use(ScreenScrollViewSurface);
  const searchInset = useSearchToolbarInset(search);
  const { environmentId } = environment;
  const { instanceId } = provider;
  const policy = environment.serverConfig?.managedPolicy;
  const connected = environment.connection.phase === "connected";
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const preferences = useModelPreferences(environmentId);
  const [reordering, setReordering] = useState(false);
  // A row switched on its own stays put until the list is regrouped, so it never jumps away.
  const [heldPlacements, setHeldPlacements] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  if (preferences === null) return null;

  const favoritesLocked = isManagedSettingPath(policy, "favorites");
  const orderLocked = isManagedSettingPath(policy, `providerModelPreferences.${instanceId}`);
  const editable = connected && canWrite;
  const favorites = preferences.favorites.flatMap((favorite) =>
    favorite.provider === instanceId ? [favorite.model] : [],
  );
  const saved = preferences.providerModelPreferences[instanceId];
  const hiddenModels = new Set(saved?.hiddenModels);
  const listed = withUnreportedFavorites(provider.models, favorites);
  const placement = {
    favoriteModels: new Set(favorites),
    hiddenModels: new Set(
      listed.flatMap(({ slug }) =>
        (heldPlacements.get(slug) ?? hiddenModels.has(slug)) ? [slug] : [],
      ),
    ),
  };
  const models = groupModelsForDisplay(listed, {
    ...placement,
    modelOrder: saved?.modelOrder ?? [],
  });
  const builtIn = provider.models.filter((model) => !model.isCustom);
  const hiddenCount = builtIn.filter((model) => hiddenModels.has(model.slug)).length;
  const allHidden = hiddenCount === builtIn.length;

  const needle = search?.value.trim().toLowerCase() ?? "";
  const shown = needle
    ? models.filter(
        (model) =>
          model.name.toLowerCase().includes(needle) || model.slug.toLowerCase().includes(needle),
      )
    : models;
  const groupLabels: Record<ModelListGroup, string> = {
    favorite: gt("Favorites"),
    visible: gt("All", { $context: "group of all visible models" }),
    hidden: gt("Hidden from picker"),
  };
  const items = shown.flatMap((model, index): ModelListItem[] => {
    const group = modelListGroup(model, placement);
    const previous = shown[index - 1];
    const next = shown[index + 1];
    const isFirst = previous === undefined || modelListGroup(previous, placement) !== group;
    const labeled = isFirst && (group !== "visible" || favorites.length > 0);
    return [
      ...(labeled
        ? [{ kind: "group" as const, key: `group:${group}`, label: groupLabels[group] }]
        : []),
      {
        kind: "model",
        key: model.slug,
        model,
        group,
        isFirst,
        isLast: next === undefined || modelListGroup(next, placement) !== group,
      },
    ];
  });

  const setHidden = (slugs: ReadonlyArray<string>, hidden: boolean) =>
    void preferences.edit({
      setModelsHidden: slugs.map((model) => ({ provider: instanceId, model, hidden })),
    });
  const move = (slug: string, direction: -1 | 1) => {
    const modelOrder = moveModelInGroup(models, placement, slug, direction);
    if (!modelOrder) return;
    void Haptics.selectionAsync();
    void preferences.edit({ setProviderModelOrder: { provider: instanceId, modelOrder } });
  };
  const notice = !connected
    ? gt("Connect this environment to manage it.")
    : !canWrite
      ? gt("This session can view {environment}''s providers but can't change their settings.", {
          environment: environment.label,
        })
      : policy && (favoritesLocked || orderLocked)
        ? gt("Managed by {organization}.", { organization: policy.organization })
        : null;

  const renderModel = ({ model, group, isFirst, isLast }: ModelListItem & { kind: "model" }) => {
    const { slug, name } = model;
    const isFavorite = group === "favorite";
    const isHidden = !model.isCustom && hiddenModels.has(slug);
    return (
      <View
        className={cn(
          "min-h-14 flex-row items-center bg-grouped-card pr-4",
          reordering ? "pl-4" : "pl-1",
          isFirst && "rounded-t-2xl",
          isLast ? "rounded-b-2xl" : "border-b border-border-subtle",
        )}
      >
        {reordering ? null : (
          <IconButton
            icon={isFavorite ? "star.fill" : "star"}
            tintColorClassName={isFavorite ? "accent-icon" : "accent-icon-subtle"}
            accessibilityLabel={
              isFavorite
                ? gt("Remove {name} from favorites", { name })
                : gt("Add {name} to favorites", { name })
            }
            disabled={!editable || favoritesLocked || !preferences.favoritesLoaded}
            onPress={() => {
              void Haptics.selectionAsync();
              void preferences.edit({
                setModelFavorites: [{ provider: instanceId, model: slug, favorite: !isFavorite }],
              });
            }}
          />
        )}
        <View accessible className="min-w-0 flex-1 gap-0.5 py-2 pr-2">
          <Text
            numberOfLines={2}
            className={cn("text-base", isHidden ? "text-foreground-muted" : "text-foreground")}
          >
            {name}
          </Text>
          {model.isCustom || name !== slug ? (
            <Text numberOfLines={2} className="text-xs text-foreground-muted">
              {[
                name === slug ? null : slug,
                model.isCustom ? gt("custom", { $context: "badge, user-added model" }) : null,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
            </Text>
          ) : null}
        </View>
        {!reordering ? (
          <ThemedSwitch
            accessibilityLabel={gt("Show {name} in the model picker", { name })}
            accessibilityHint={
              model.isCustom ? gt("Custom models are always shown in the picker") : undefined
            }
            style={{ alignSelf: "center" }}
            value={!isHidden}
            disabled={!editable || orderLocked || model.isCustom}
            onValueChange={(shownInPicker) => {
              setHeldPlacements((held) =>
                held.has(slug) ? held : new Map(held).set(slug, isHidden),
              );
              setHidden([slug], !shownInPicker);
            }}
          />
        ) : group === "hidden" ? null : (
          <>
            <IconButton
              icon="arrow.up"
              accessibilityLabel={gt("Move {name} up", { name })}
              disabled={!editable || orderLocked || needle !== "" || isFirst}
              onPress={() => move(slug, -1)}
            />
            <IconButton
              icon="arrow.down"
              accessibilityLabel={gt("Move {name} down", { name })}
              disabled={!editable || orderLocked || needle !== "" || isLast}
              onPress={() => move(slug, 1)}
            />
          </>
        )}
      </View>
    );
  };

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      className={cn("flex-1", surface)}
      style={READABLE_WIDTH_STYLE}
      contentContainerStyle={{
        paddingHorizontal: 20,
        paddingTop: 16,
        paddingBottom:
          searchInset + dockInset + (Platform.OS === "ios" ? 18 : Math.max(insets.bottom, 18) + 18),
      }}
      contentInsetAdjustmentBehavior="automatic"
      data={items}
      extraData={{ preferences, reordering, editable }}
      estimatedItemSize={60}
      getItemType={(item) => item.kind}
      keyExtractor={(item) => item.key}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      ListHeaderComponent={
        <View className="gap-1 pb-3">
          {notice ? <Text className="px-2 text-sm text-foreground-muted">{notice}</Text> : null}
          <View className="flex-row flex-wrap items-center">
            <Text className="min-w-0 flex-1 px-2 text-sm text-foreground-muted">
              {[
                gt("{count, plural, one {{count} model} other {{count} models}}", {
                  count: provider.models.length,
                }),
                favorites.length > 0
                  ? gt("{count, plural, one {{count} favorite} other {{count} favorites}}", {
                      count: favorites.length,
                    })
                  : null,
                hiddenCount > 0
                  ? gt("{count, plural, one {{count} hidden} other {{count} hidden}}", {
                      count: hiddenCount,
                    })
                  : null,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
            </Text>
            {editable && !orderLocked ? (
              <>
                {builtIn.length > 0 && !reordering ? (
                  <Button
                    tone="text"
                    size="compact"
                    label={allHidden ? gt("Enable all") : gt("Disable all")}
                    onPress={() => {
                      setHeldPlacements(new Map());
                      setHidden(
                        builtIn.map((model) => model.slug),
                        !allHidden,
                      );
                    }}
                  />
                ) : null}
                {models.length > 1 ? (
                  <Button
                    tone="text"
                    size="compact"
                    label={reordering ? gt("Done") : gt("Reorder")}
                    onPress={() => {
                      setHeldPlacements(new Map());
                      setReordering(!reordering);
                    }}
                  />
                ) : null}
              </>
            ) : null}
          </View>
        </View>
      }
      ListEmptyComponent={
        <Text className="px-2 py-4 text-sm text-foreground-muted">
          {needle ? gt("No models match") : gt("No models reported for this provider yet.")}
        </Text>
      }
      renderItem={({ item }) =>
        item.kind === "group" ? (
          <Text
            accessibilityRole="header"
            className="px-2 pb-2 pt-4 text-sm font-t3-medium text-foreground-muted"
          >
            {item.label}
          </Text>
        ) : (
          renderModel(item)
        )
      }
    />
  );
}
