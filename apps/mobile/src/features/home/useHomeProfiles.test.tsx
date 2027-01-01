import { EnvironmentId } from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import { AtomRegistry } from "effect/reactivity";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const fixture = vi.hoisted(() => ({
  subscribe: vi.fn<(request: { environmentId: string }) => unknown>(),
}));

vi.mock("../../state/preferences", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return { mobilePreferencesAtom: Atom.make(AsyncResult.success({})) };
});
vi.mock("../../state/server", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const config = Atom.make({
    environment: { capabilities: { bots: true, botProjectChats: true } },
  });
  const directory = Atom.make(
    AsyncResult.success({ bots: [{ id: "bolt", enabled: true, kind: "coding" }] }),
  );
  return {
    serverEnvironment: {
      configValueAtom: () => config,
      botsSubscribe: fixture.subscribe.mockReturnValue(directory),
    },
  };
});
vi.mock("../../state/session", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentSession: { sessionStateAtom: Atom.family((host: string) => Atom.make(host)) },
    sessionHasScope: (host: string) => host !== "guest",
  };
});

import { useHomeProfiles } from "./useHomeProfiles";

const hosts = ["home", "desk", "guest", "away"].map((name) => ({
  environmentId: EnvironmentId.make(name),
  label: name,
  connectionState: name === "away" ? ("offline" as const) : ("connected" as const),
}));

it.each([
  { visible: false, selected: null, expected: "" },
  { visible: true, selected: "away", expected: "" },
  { visible: true, selected: "guest", expected: "" },
  { visible: true, selected: "desk", expected: "desk" },
  { visible: true, selected: null, expected: "home desk" },
])(
  "loads $expected profiles when visible=$visible and selected=$selected",
  ({ visible, selected, expected }) => {
    const registry = AtomRegistry.make();
    function View() {
      const profiles = useHomeProfiles(
        hosts,
        selected ? EnvironmentId.make(selected) : null,
        visible,
      );
      return profiles.map((profile) => profile.environmentId).join(" ");
    }
    fixture.subscribe.mockClear();
    try {
      expect(
        renderToStaticMarkup(
          <RegistryContext.Provider value={registry}>
            <View />
          </RegistryContext.Provider>,
        ),
      ).toBe(expected);
      expect(fixture.subscribe.mock.calls.map(([input]) => input.environmentId).join(" ")).toBe(
        expected,
      );
    } finally {
      registry.dispose();
    }
  },
);
