import type { CheckoutEvidence, FixJob } from "@t3tools/contracts";
import { act } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { environmentId, hostCommand, mount } from "./cards.test-support";

vi.mock("react-native", async () => (await import("./cards.test-support")).reactNativeMock);
vi.mock("expo-image", async () => (await import("./cards.test-support")).expoImageMock);
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/GlassSurface", () => ({ GlassSurface: () => null }));
vi.mock("../../../components/ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    options: ReadonlyArray<{ value: string; label: string }>;
    onSelect: (value: string) => void;
  }) =>
    props.options.map(({ value, label }) => (
      <button key={value} type="button" onClick={() => props.onSelect(value)}>
        {label}
      </button>
    )),
}));
vi.mock("../../threads/MobileBots", () => ({ MobileBotBadge: () => null }));
vi.mock("../../../state/presentation", async () => ({
  ...(await import("./cards.test-support")).presentationMock,
}));
vi.mock("../../../state/server", async () => {
  const { hostCommand } = await import("./cards.test-support");
  return { serverEnvironment: { privateFixTry: hostCommand("try") } };
});

import { serverEnvironment } from "../../../state/server";
import { TryCheckout } from "./TryCheckout";

const { calls } = serverEnvironment.privateFixTry as unknown as ReturnType<typeof hostCommand>;
const job = { jobId: "job", revision: 4 } as FixJob;
const evidence = (id: string) =>
  ({
    id,
    viewport: { width: 480, height: 440 },
    observations: [4999, 5000, 5001].map((subtotalCents) => ({ subtotalCents })),
  }) as unknown as CheckoutEvidence["after"];
const captures = (afterId: string, now = "bm93") => ({ afterId, before: "YmVmb3Jl", now });
const onRefresh = vi.fn();
const view = (afterId = "after", revision = 4) => (
  <TryCheckout
    environmentId={environmentId}
    job={{ ...job, revision }}
    after={evidence(afterId)}
    onRefresh={onRefresh}
  />
);
const before = "Before · recorded";
const now = "Now · this worktree";

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
});

it("compares the captures and asks the host again for another subtotal", async () => {
  using card = mount(view());
  await card.tap("Try checkout");
  expect(calls[0]!.input).toEqual({
    jobId: "job",
    revision: 4,
    afterId: "after",
    subtotalCents: 5000,
  });
  await calls[0]!.succeed(captures("after"));
  expect(card.image(now)!.src).toBe("data:image/png;base64,bm93");
  await card.tap(before);
  expect(card.image(before)!.src).toBe("data:image/png;base64,YmVmb3Jl");

  await card.tap("$50.01");
  expect(card.image(before)).toBeNull();
  expect(card.button("$49.99")!.disabled).toBe(true);
  await card.tap("$49.99");
  expect(calls.map(({ input }) => input)).toMatchObject([
    { subtotalCents: 5000 },
    { subtotalCents: 5001 },
  ]);
  await calls[1]!.succeed(captures("after"));
  await card.tap("Close preview");
  expect(card.image(before)).toBeNull();
});

it("drops captures that belong to an older result", async () => {
  using card = mount(view("old"));
  await card.tap("Try checkout");
  card.rerender(view("new", 5));
  await calls[0]!.succeed(captures("old"));
  expect(card.image(now)).toBeNull();
  expect(card.buttons()).toEqual(["Try checkout"]);

  await card.tap("Try checkout");
  await calls[1]!.succeed(captures("old"));
  expect(card.image(now)).toBeNull();
  expect(card.text()).toContain("The live preview is unavailable.");
});

it("shows no capture after a refusal and asks for the current result", async () => {
  using card = mount(view());
  await card.tap("Try checkout");
  await calls[0]!.refuse();
  expect(card.text()).toContain("The live preview is unavailable. Recheck the worktree.");
  expect(card.buttons()).toEqual(["Try checkout"]);
  expect(onRefresh).toHaveBeenCalledOnce();
  expect(calls).toHaveLength(1);
});

it("reports a capture the phone cannot draw", async () => {
  using card = mount(view());
  await card.tap("Try checkout");
  await calls[0]!.succeed(captures("after"));
  act(() => void card.image(now)!.dispatchEvent(new Event("error")));
  expect(card.image(now)).toBeNull();
  expect(card.text()).toContain("The live preview is unavailable.");
});

it("removes the preview when access is lost", async () => {
  using card = mount(view());
  await card.tap("Try checkout");
  await calls[0]!.succeed(captures("after"));
  card.setAccess({ allowed: false });
  expect(card.text()).toBe("");
});
