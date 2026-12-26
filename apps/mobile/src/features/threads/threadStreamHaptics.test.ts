import type { EnvironmentThread } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { describe, expect, it, vi } from "vite-plus/test";

import type { Preferences } from "../../persistence/mobile-preferences";

const { preferencesAtom, threadAtom } = await vi.hoisted(async () => {
  const { AsyncResult: Result, Atom } = await import("effect/reactivity");
  return {
    preferencesAtom: Atom.make<AsyncResult.AsyncResult<Preferences>>(Result.initial(true)),
    threadAtom: Atom.make<EnvironmentThread | null>(null),
  };
});
vi.mock("expo-haptics", () => ({ selectionAsync: vi.fn() }));
vi.mock("../../state/preferences", () => ({ mobilePreferencesAtom: preferencesAtom }));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { threadAtom: () => threadAtom },
}));

import { shouldTickStreamHaptic, threadStreamHaptics } from "./threadStreamHaptics";

const mark = (id: string, textLength: number) => ({ id, textLength });

const streamingThread = (messageId: string) =>
  ({
    projection: {
      messages: [{ id: messageId, role: "assistant", streaming: true, text: "Hi" }],
    },
  }) as unknown as EnvironmentThread;

describe("shouldTickStreamHaptic", () => {
  it("ticks for a new stream even inside the throttle window", () => {
    expect(
      shouldTickStreamHaptic({
        enabled: true,
        previous: mark("a", 40),
        latest: mark("b", 1),
        lastTickAt: 0,
        now: 10,
      }),
    ).toBe(true);
    expect(
      shouldTickStreamHaptic({
        enabled: true,
        previous: null,
        latest: mark("a", 1),
        lastTickAt: 0,
        now: 10,
      }),
    ).toBe(true);
  });

  it("throttles growth of the same stream", () => {
    const growth = {
      enabled: true,
      previous: mark("a", 10),
      latest: mark("a", 20),
      lastTickAt: 1_000,
    };
    expect(shouldTickStreamHaptic({ ...growth, now: 1_200 })).toBe(false);
    expect(shouldTickStreamHaptic({ ...growth, now: 1_320 })).toBe(true);
  });

  it("stays quiet when nothing streams or the text did not grow", () => {
    const idle = { enabled: true, previous: mark("a", 10), lastTickAt: 0, now: 5_000 };
    expect(shouldTickStreamHaptic({ ...idle, latest: null })).toBe(false);
    expect(shouldTickStreamHaptic({ ...idle, latest: mark("a", 10) })).toBe(false);
  });
});

describe("threadStreamHaptics", () => {
  const ref = { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("thread-1") };

  it.each([
    { setting: "never changed", preferences: AsyncResult.success({}), ticks: 1 },
    {
      setting: "on",
      preferences: AsyncResult.success({ streamingHapticsEnabled: true }),
      ticks: 1,
    },
    {
      setting: "off",
      preferences: AsyncResult.success({ streamingHapticsEnabled: false }),
      ticks: 0,
    },
    { setting: "still loading", preferences: AsyncResult.initial(true), ticks: 0 },
  ])("ticks $ticks times for a new reply when the setting is $setting", (scenario) => {
    vi.mocked(Haptics.selectionAsync).mockClear();
    const registry = AtomRegistry.make();
    registry.set(preferencesAtom, scenario.preferences);
    const unmount = registry.mount(threadStreamHaptics(ref));

    registry.set(threadAtom, streamingThread("reply-1"));
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(scenario.ticks);

    unmount();
    registry.dispose();
  });

  it("goes quiet in an open thread as soon as it is switched off", () => {
    vi.mocked(Haptics.selectionAsync).mockClear();
    const registry = AtomRegistry.make();
    registry.set(preferencesAtom, AsyncResult.success({}));
    const unmount = registry.mount(threadStreamHaptics(ref));
    registry.set(threadAtom, streamingThread("reply-1"));

    registry.set(preferencesAtom, AsyncResult.success({ streamingHapticsEnabled: false }));
    registry.set(threadAtom, streamingThread("reply-2"));
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);

    unmount();
    registry.dispose();
  });
});
