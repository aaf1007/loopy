import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as Stream from "effect/Stream";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({ environment: { capabilities: { bots: true } } }),
}));
vi.mock("../../state/shell", () => ({ environmentShell: { statusAtom: () => live } }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../threads/MobileBots", async () => {
  const { useEnvironmentQuery } = await import("../../state/query");
  return { useMobileBots: () => useEnvironmentQuery(directory) };
});
import { useMobileBotAccess } from "./useMobileBotAccess";
const live = Atom.make("live");
const home = ThreadId.make("home");
const directory = Atom.make(
  Stream.concat(
    Stream.make({ bots: [{ id: "bot", enabled: true, homeThreadId: home }] }),
    Stream.never,
  ),
);
function View() {
  const state = useMobileBotAccess(EnvironmentId.make("host"), { id: "bot", home: true }, home);
  return state.current ? "visible" : "hidden";
}
it("uses an open directory stream only while the host is live", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const registry = AtomRegistry.make();
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <View />
        </RegistryContext>,
      ),
    );
    expect(registry.get(directory)).toMatchObject({ _tag: "Success", waiting: true });
    expect(node.textContent).toBe("visible");
    act(() => registry.set(live, "cached"));
    expect(node.textContent).toBe("hidden");
  } finally {
    act(() => root.unmount());
    registry.dispose();
    vi.unstubAllGlobals();
  }
});
