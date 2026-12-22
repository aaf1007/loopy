import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { collectProviderUsageLimits } from "@t3tools/shared/usageLimits";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => {
  const Box = ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>;
  return { Pressable: Box, ScrollView: Box, View: Box };
});
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <p>{children}</p>,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../usage/usageLimitsRefresh", () => ({}));
vi.mock("../usage/usageProviders", () => ({
  usageProviderKind: () => null,
  useProviderColors: () => ({}),
}));

import { ComposerUsageLimits } from "./ComposerUsageLimits";

const now = Date.parse("2026-10-25T16:00:00.000Z");
const checkedAt = new Date(now).toISOString();

function signIn(id: string, usedPercent: number): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", type: "oauth", label: "Google AI Pro" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      credentialFingerprint: id,
      windows: [{ id: "gemini-5h", kind: "session", label: "Gemini · 5-hour", usedPercent }],
    },
  };
}

function shown(selected: ServerProvider, others: readonly ServerProvider[]) {
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const report = collectProviderUsageLimits(selected.instanceId, [...others, selected], [], now)!;
  act(() =>
    root.render(
      <ComposerUsageLimits
        report={report}
        environmentId={EnvironmentId.make("environment")}
        maxHeight={400}
        onClose={() => {}}
      />,
    ),
  );
  return [...container.querySelectorAll("p")]
    .map((line) => line.textContent)
    .filter((line) => /This thread|left$|Could not|^·/.test(line));
}

it("leads with the thread's own login, marked and unavailable once its reading is gone", () => {
  const personal = signIn("antigravity", 11);
  const work = signIn("antigravity_work", 36);
  expect(shown(work, [personal])).toEqual([
    "· Google AI Pro",
    "This thread",
    "64% left",
    "· Google AI Pro",
    "89% left",
  ]);
  const unavailable: ServerProvider = {
    ...work,
    displayName: "antigravity",
    enabled: false,
    installed: false,
    status: "error",
    availability: "unavailable",
    auth: { status: "unknown" },
    usageLimits: undefined,
  };
  expect(shown(unavailable, [personal])).toEqual([
    "This thread",
    "Could not read limits.",
    "· Google AI Pro",
    "89% left",
  ]);
  expect(shown(work, [])).toEqual(["· Google AI Pro", "64% left"]);
});
