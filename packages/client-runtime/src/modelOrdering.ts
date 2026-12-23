import type { ProviderInstanceId, ServerProviderModel } from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

export interface ModelSlugItem {
  readonly slug: string;
}

export interface ProviderModelItem extends ModelSlugItem {
  readonly instanceId: ProviderInstanceId;
}

export function providerModelKey(instanceId: ProviderInstanceId, slug: string): string {
  return `${instanceId}:${slug}`;
}

function rankByValue(values: ReadonlyArray<string>): ReadonlyMap<string, number> {
  return new Map(Arr.map(values, (value, index) => [value, index] as const));
}

function toSet(
  values: ReadonlySet<string> | ReadonlyArray<string> | undefined,
): ReadonlySet<string> {
  return values instanceof Set ? values : new Set(values ?? []);
}

function byOptionalRank<T>(rank: (item: T) => number | undefined): Order.Order<T> {
  return Order.mapInput(Order.Number, (item: T) => rank(item) ?? Number.POSITIVE_INFINITY);
}

function byTrueFirst<T>(predicate: (item: T) => boolean): Order.Order<T> {
  return Order.mapInput(Order.flip(Order.Boolean), predicate);
}

export function sortModelsForProviderInstance<T extends ModelSlugItem>(
  models: ReadonlyArray<T>,
  options?: {
    readonly modelOrder?: ReadonlyArray<string>;
    readonly favoriteModels?: ReadonlySet<string> | ReadonlyArray<string>;
    readonly groupFavorites?: boolean;
  },
): T[] {
  const modelOrder = options?.modelOrder ?? [];
  const favoriteModels = toSet(options?.favoriteModels);
  const orderBySlug = rankByValue(modelOrder);
  const originalOrder = rankByValue(Arr.map(models, (model) => model.slug));
  const orders: Array<Order.Order<T>> = [
    ...(options?.groupFavorites === true
      ? [byTrueFirst<T>((model) => favoriteModels.has(model.slug))]
      : []),
    byOptionalRank((model) => orderBySlug.get(model.slug)),
    byOptionalRank((model) => originalOrder.get(model.slug)),
  ];

  return Arr.sort(models, Order.combineAll(orders));
}

export function sortProviderModelItems<T extends ProviderModelItem>(
  items: ReadonlyArray<T>,
  options?: {
    readonly favoriteModelKeys?: ReadonlySet<string> | ReadonlyArray<string>;
    readonly groupFavorites?: boolean;
    readonly instanceOrder?: ReadonlyArray<ProviderInstanceId>;
  },
): T[] {
  const favoriteModelKeys = toSet(options?.favoriteModelKeys);
  const instanceOrder = new Map(
    Arr.map(options?.instanceOrder ?? [], (instanceId, index) => [instanceId, index] as const),
  );
  const originalOrder = rankByValue(
    Arr.map(items, (item) => providerModelKey(item.instanceId, item.slug)),
  );
  const orders: Array<Order.Order<T>> = [
    ...(options?.groupFavorites === true
      ? [
          byTrueFirst<T>((item) =>
            favoriteModelKeys.has(providerModelKey(item.instanceId, item.slug)),
          ),
        ]
      : []),
    byOptionalRank((item) => instanceOrder.get(item.instanceId)),
    byOptionalRank((item) => originalOrder.get(providerModelKey(item.instanceId, item.slug))),
  ];

  return Arr.sort(items, Order.combineAll(orders));
}

interface ListedModel extends ModelSlugItem {
  readonly isCustom: boolean;
}

interface ModelListPreferences {
  readonly favoriteModels: ReadonlySet<string>;
  readonly hiddenModels: ReadonlySet<string>;
}

export type ModelListGroup = "favorite" | "visible" | "hidden";

/** The part of a model settings list a model sits in. Custom models are never hidden. */
export function modelListGroup(
  model: ListedModel,
  { favoriteModels, hiddenModels }: ModelListPreferences,
): ModelListGroup {
  if (favoriteModels.has(model.slug)) return "favorite";
  return !model.isCustom && hiddenModels.has(model.slug) ? "hidden" : "visible";
}

/** Orders a model settings list: favorites, then models in the picker, then hidden ones. */
export function groupModelsForDisplay<T extends ListedModel>(
  models: ReadonlyArray<T>,
  options: ModelListPreferences & { readonly modelOrder: ReadonlyArray<string> },
): T[] {
  const ordered = sortModelsForProviderInstance(models, { modelOrder: options.modelOrder });
  const inGroup = (group: ModelListGroup) =>
    ordered.filter((model) => modelListGroup(model, options) === group);
  return [...inGroup("favorite"), ...inGroup("visible"), ...inGroup("hidden")];
}

/**
 * The provider's full model order after moving one model a place within its group, or null when
 * it has nowhere to go. `models` is the whole list from `groupModelsForDisplay`.
 */
export function moveModelInGroup(
  models: ReadonlyArray<ListedModel>,
  preferences: ModelListPreferences,
  slug: string,
  direction: -1 | 1,
): string[] | null {
  const index = models.findIndex((model) => model.slug === slug);
  const model = models[index];
  const neighbor = models[index + direction];
  if (!model || !neighbor) return null;
  if (modelListGroup(model, preferences) !== modelListGroup(neighbor, preferences)) return null;
  const order = models.map((entry) => entry.slug);
  order[index] = neighbor.slug;
  order[index + direction] = slug;
  return order;
}

/**
 * A favorite the provider no longer reports (disabled, signed out, model removed) still needs a
 * row, or its star could never be cleared.
 */
export function withUnreportedFavorites(
  models: ReadonlyArray<ServerProviderModel>,
  favoriteModels: ReadonlyArray<string>,
): ServerProviderModel[] {
  const reported = new Set(models.map((model) => model.slug));
  return [
    ...models,
    ...favoriteModels.flatMap((slug): ServerProviderModel[] =>
      reported.has(slug) ? [] : [{ slug, name: slug, isCustom: false, capabilities: null }],
    ),
  ];
}
