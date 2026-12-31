import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-sqlite", () => ({}));

import * as MobileDatabase from "./mobile-database";
import * as MobilePreferences from "./mobile-preferences";
import * as MobileSecureStorage from "./mobile-secure-storage";

function withPreferences(payload: object) {
  return MobilePreferences.layer.pipe(
    Layer.provide([
      Layer.mock(MobileDatabase.MobileDatabase, {
        loadPreferencesJson: Effect.succeedSome({ payload: JSON.stringify(payload), updatedAt: 1 }),
      }),
      Layer.mock(MobileSecureStorage.MobileSecureStorage, { getItem: () => Effect.succeed(null) }),
    ]),
  );
}

it.effect.each(["combined", "grouped", "bots", "agents", "invalid", undefined])(
  "restores a supported bot display preference %s",
  (botSidebar) =>
    Effect.gen(function* () {
      const store = yield* MobilePreferences.MobilePreferencesStore;
      expect((yield* store.load).botSidebar).toBe(
        botSidebar === "invalid" ? undefined : botSidebar,
      );
    }).pipe(Effect.provide(withPreferences({ botSidebar }))),
);

it.effect.each([
  { stored: { full: "snooze", secondary: "copy-thread" }, restored: true },
  { stored: { full: "pin", secondary: "pin" }, restored: false },
  { stored: { full: "archive", secondary: "snooze" }, restored: false },
])("restores a usable pair of swipe actions: $stored", ({ stored, restored }) =>
  Effect.gen(function* () {
    const store = yield* MobilePreferences.MobilePreferencesStore;

    expect((yield* store.load).threadSwipes).toEqual(restored ? stored : undefined);
  }).pipe(Effect.provide(withPreferences({ threadSwipes: stored }))),
);
