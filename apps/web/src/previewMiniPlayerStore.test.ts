import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { removeLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";
import {
  browserMiniPlayerSource,
  PREVIEW_MINI_PLAYER_POSITION_KEY,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "./previewMiniPlayerStore";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const refB = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-B"));
const tabA = browserMiniPlayerSource("tab-a");
const tabB = browserMiniPlayerSource("tab-b");
const positionIn = (ref: typeof refA) =>
  selectThreadPreviewMiniPlayer(usePreviewMiniPlayerStore.getState().byThreadKey, ref)?.position;

beforeEach(() => {
  usePreviewMiniPlayerStore.setState({ byThreadKey: {} });
  removeLocalStorageItem(PREVIEW_MINI_PLAYER_POSITION_KEY);
});

describe("previewMiniPlayerStore", () => {
  it("ignores stale drag updates after the floating tab changes", () => {
    usePreviewMiniPlayerStore.getState().open(refA, tabA);
    usePreviewMiniPlayerStore.getState().open(refA, tabB);
    usePreviewMiniPlayerStore.getState().move(refA, "browser:tab-a", { x: 100, y: 100 });

    expect(
      selectThreadPreviewMiniPlayer(usePreviewMiniPlayerStore.getState().byThreadKey, refA),
    ).toEqual({
      source: tabB,
      position: null,
      width: null,
      lastInteraction: "drag",
    });
  });

  it("opens later previews where the last finished drag left one", () => {
    const store = usePreviewMiniPlayerStore.getState();
    store.open(refA, tabA);
    store.rememberPosition(refA, "browser:tab-a", { x: 40, y: 60 });
    store.open(refA, tabB);
    // The drag that started on tab A reports in after tab B replaced it, then after the close.
    store.rememberPosition(refA, "browser:tab-a", { x: 500, y: 500 });
    store.close(refA);
    store.rememberPosition(refA, "browser:tab-b", { x: 600, y: 600 });

    store.open(refA, tabA);
    store.open(refB, tabB);
    expect([positionIn(refA), positionIn(refB)]).toEqual([
      { x: 40, y: 60 },
      { x: 40, y: 60 },
    ]);
  });

  it("opens in the default spot when the remembered position is unreadable", () => {
    using _error = vi.spyOn(console, "error").mockImplementation(() => {});
    setLocalStorageItem(PREVIEW_MINI_PLAYER_POSITION_KEY, { x: "left" }, Schema.Unknown);
    usePreviewMiniPlayerStore.getState().open(refA, tabA);
    expect(positionIn(refA)).toBeNull();
  });
});
