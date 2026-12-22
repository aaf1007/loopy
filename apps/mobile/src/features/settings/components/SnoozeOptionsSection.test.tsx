import {
  DEFAULT_SNOOZE_PRESETS,
  MAX_SNOOZE_PRESETS,
  type SnoozePresetSetting,
} from "@t3tools/contracts/settings";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, Button, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  Button: (props: {
    label?: string;
    description?: string;
    detail?: string;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button
      disabled={props.disabled}
      onClick={props.onPress}
      aria-label={props.accessibilityLabel ?? props.label}
    >
      {[props.label, props.detail, props.description].filter(Boolean).join(" | ")}
    </button>
  ),
  mocks: { nowMs: 0, pickTime: (_date: Date) => {}, setAmount: (_amount: string) => {} },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Pressable: Button,
  ScrollView: Children,
  View: Children,
}));
vi.mock("@expo/ui/community/datetime-picker", () => ({
  DateTimePicker: (props: { onValueChange: (event: unknown, date: Date) => void }) => {
    mocks.pickTime = (date) => props.onValueChange({}, date);
    return null;
  },
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: Children,
  AppTextInput: (props: { onChangeText: (value: string) => void }) => {
    mocks.setAmount = props.onChangeText;
    return null;
  },
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/Chip", () => ({ Chip: Button }));
vi.mock("../../../components/ui/ListRow", () => ({ ListRow: Button }));
vi.mock("../../../components/ui/ListActionRow", () => ({ ListActionRow: Button }));
vi.mock("../../../components/ui/ListSection", () => ({ ListSection: Children }));
vi.mock("./SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("../../../components/ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    options: readonly { value: string; label: string }[];
    onSelect: (value: string) => void;
  }) =>
    props.options.map((option) => (
      <button
        key={option.value}
        aria-label={option.label}
        onClick={() => props.onSelect(option.value)}
      />
    )),
}));
vi.mock("../../../components/ui/Sheet", () => ({
  Sheet: ({ title, children }: { title: string; children: ReactNode }) => (
    <dialog open aria-label={title}>
      {children}
    </dialog>
  ),
}));
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => mocks.nowMs }));

import { SnoozeOptionsSection } from "./SnoozeOptionsSection";

const onChange = vi.fn<(options: ReadonlyArray<SnoozePresetSetting>) => void>();
let root: Root;
let container: HTMLDivElement;

function show(
  options: ReadonlyArray<SnoozePresetSetting>,
  props: { mixed?: boolean; disabled?: boolean } = {},
) {
  act(() =>
    root.render(
      <SnoozeOptionsSection
        options={options}
        mixed={false}
        disabled={false}
        footer=""
        trailing={null}
        onChange={onChange}
        {...props}
      />,
    ),
  );
}

const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const press = (label: string) => act(() => button(label)!.click());
const rows = () => [...container.querySelectorAll("button")].map((entry) => entry.textContent);
const sheet = () => container.querySelector("dialog");

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  onChange.mockReset();
  // A Wednesday, 16:00 local.
  mocks.nowMs = new Date(2026, 9, 28, 16, 0).getTime();
});

afterEach(() => act(() => root.unmount()));

describe("SnoozeOptionsSection", () => {
  it("lists options soonest first and says why one is missing from the menu", () => {
    show([
      { kind: "at", day: "monday", time: "09:00" },
      { kind: "at", day: "today", time: "09:00" },
      { kind: "after", minutes: 60 },
      { kind: "after", minutes: 60 },
    ]);
    expect(rows().slice(0, 4)).toEqual([
      expect.stringMatching(/^In 1 hour \| 5:00/),
      "In 1 hour | Duplicate of an option above",
      expect.stringMatching(/^Monday \| 9:00.* \| Next week$/),
      expect.stringMatching(/^Today \| 9:00.* \| Passed for today$/),
    ]);
  });

  it("saves a new time for one option once, and leaves the others alone", () => {
    show(DEFAULT_SNOOZE_PRESETS);
    press("Monday");
    act(() => mocks.pickTime(new Date(2026, 0, 1, 7, 5)));
    act(() => mocks.pickTime(new Date(2026, 0, 1, 7, 30)));
    expect(onChange).not.toHaveBeenCalled();
    press("Save");
    expect(onChange).toHaveBeenCalledExactlyOnceWith([
      ...DEFAULT_SNOOZE_PRESETS.slice(0, 4),
      { kind: "at", day: "monday", time: "07:30" },
    ]);
    expect(sheet()).toBeNull();
  });

  it("turns a set time into a duration and refuses one outside the limits", () => {
    show([{ kind: "at", day: "tomorrow", time: "09:00" }]);
    press("Tomorrow");
    press("Duration");
    press("Days");
    for (const amount of ["", "0", "1.5", "31"]) {
      act(() => mocks.setAmount(amount));
      expect(button("Save")!.disabled, amount).toBe(true);
    }
    act(() => mocks.setAmount("30"));
    press("Save");
    expect(onChange).toHaveBeenCalledExactlyOnceWith([{ kind: "after", minutes: 43_200 }]);
  });

  it("edits the same option after another client changed the list", () => {
    show(DEFAULT_SNOOZE_PRESETS);
    press("Tomorrow");
    show([{ kind: "after", minutes: 5 }, DEFAULT_SNOOZE_PRESETS[3]!]);
    // The sheet's chips come after the rows; its Saturday chip is the only Saturday here.
    press("Saturday");
    press("Save");
    expect(onChange).toHaveBeenCalledExactlyOnceWith([
      { kind: "after", minutes: 5 },
      { kind: "at", day: "saturday", time: "09:00" },
    ]);
  });

  it("removes an option, down to an empty list", () => {
    show([{ kind: "after", minutes: 60 }]);
    expect(container.textContent).not.toContain("Menus offer only Custom…");
    press("In 1 hour");
    press("Remove");
    expect(onChange).toHaveBeenCalledExactlyOnceWith([]);
    show([]);
    expect(container.textContent).toContain("Menus offer only Custom…");
  });

  it("adds an option that is not in the list yet, until the list is full", () => {
    show(DEFAULT_SNOOZE_PRESETS);
    press("Add option");
    expect(button("Remove")).toBeNull();
    press("Save");
    expect(onChange).toHaveBeenCalledExactlyOnceWith([
      ...DEFAULT_SNOOZE_PRESETS,
      { kind: "after", minutes: 30 },
    ]);
    show(
      Array.from({ length: MAX_SNOOZE_PRESETS }, (_, index) => ({
        kind: "after",
        minutes: index + 1,
      })),
    );
    expect(button("Add option")!.disabled).toBe(true);
    expect(button("Add option")!.textContent).toContain("Up to 8 options");
  });

  it("offers a reset only when the list differs from the defaults", () => {
    const reset = "Reset snooze options to default";
    show(DEFAULT_SNOOZE_PRESETS);
    expect(button(reset)).toBeNull();
    show(DEFAULT_SNOOZE_PRESETS.slice(1));
    press(reset);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(DEFAULT_SNOOZE_PRESETS);
  });

  it("writes an unchanged option only when the environments disagree", () => {
    show(DEFAULT_SNOOZE_PRESETS);
    press("Monday");
    press("Save");
    expect(onChange).not.toHaveBeenCalled();
    show(DEFAULT_SNOOZE_PRESETS, { mixed: true });
    expect(button("Reset snooze options to default")).not.toBeNull();
    press("Monday");
    press("Save");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(DEFAULT_SNOOZE_PRESETS);
  });

  it("shows the options but changes nothing while disabled", () => {
    show(DEFAULT_SNOOZE_PRESETS.slice(1), { disabled: true });
    expect([...container.querySelectorAll("button")].every((entry) => entry.disabled)).toBe(true);
  });
});
