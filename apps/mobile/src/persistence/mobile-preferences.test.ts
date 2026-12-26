import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-sqlite", () => ({}));

import * as MobileDatabase from "./mobile-database";
import * as MobilePreferences from "./mobile-preferences";
import * as MobileSecureStorage from "./mobile-secure-storage";

it.effect.each([
  { stored: { full: "snooze", secondary: "copy-thread" }, restored: true },
  { stored: { full: "pin", secondary: "pin" }, restored: false },
  { stored: { full: "archive", secondary: "snooze" }, restored: false },
])("restores a usable pair of swipe actions: $stored", ({ stored, restored }) =>
  Effect.gen(function* () {
    const store = yield* MobilePreferences.MobilePreferencesStore;

    expect((yield* store.load).threadSwipes).toEqual(restored ? stored : undefined);
  }).pipe(
    Effect.provide(
      MobilePreferences.layer.pipe(
        Layer.provide([
          Layer.mock(MobileDatabase.MobileDatabase, {
            loadPreferencesJson: Effect.succeedSome({
              payload: JSON.stringify({ threadSwipes: stored }),
              updatedAt: 1,
            }),
          }),
          Layer.mock(MobileSecureStorage.MobileSecureStorage, {
            getItem: () => Effect.succeed(null),
          }),
        ]),
      ),
    ),
  ),
);
