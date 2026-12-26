import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-sqlite", () => ({}));

import * as MobileDatabase from "../../persistence/mobile-database";
import * as MobilePreferences from "../../persistence/mobile-preferences";
import * as MobileSecureStorage from "../../persistence/mobile-secure-storage";

it.effect("restores hidden viewed files and the comment order after a restart", () => {
  const saved = { pullRequestHideViewedFiles: true, pullRequestNewestFirst: false };
  return Effect.gen(function* () {
    const store = yield* MobilePreferences.MobilePreferencesStore;

    expect(yield* store.load).toEqual(saved);
  }).pipe(
    Effect.provide(
      MobilePreferences.layer.pipe(
        Layer.provide([
          Layer.mock(MobileDatabase.MobileDatabase, {
            loadPreferencesJson: Effect.succeedSome({
              payload: JSON.stringify(saved),
              updatedAt: 1,
            }),
          }),
          Layer.mock(MobileSecureStorage.MobileSecureStorage, {
            getItem: () => Effect.succeed(null),
          }),
        ]),
      ),
    ),
  );
});
