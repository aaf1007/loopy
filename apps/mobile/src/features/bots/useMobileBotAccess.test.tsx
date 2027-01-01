import { EnvironmentId, ThreadId, ProjectId } from "@t3tools/contracts";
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
    Stream.make({
      bots: [
        { id: "bot", enabled: true, homeThreadId: home },
        { id: "bolt", enabled: true, homeThreadId: null },
      ],
      teammates: [{ id: "scout", enabled: true, membership: { leadId: "bolt" } }],
    }),
    Stream.never,
  ),
);
function View() {
  const state = useMobileBotAccess(EnvironmentId.make("host"), { id: "bot", home: true }, home);
  const project = ProjectId.make("cue");
  const chat = ThreadId.make("caption");
  const bot = { id: "bot", home: false, projectId: project };
  const job = useMobileBotAccess(EnvironmentId.make("host"), bot, chat, project);
  const unrelated = useMobileBotAccess(
    EnvironmentId.make("host"),
    bot,
    chat,
    ProjectId.make("other"),
  );
  const member = { ...bot, id: "scout", leadId: "bolt" };
  const own = useMobileBotAccess(EnvironmentId.make("host"), member, chat, project);
  const other = useMobileBotAccess(
    EnvironmentId.make("host"),
    { ...member, leadId: "loopy" },
    chat,
    project,
  );
  return [state.current, job.current, unrelated.current, own.current, other.current]
    .map((value) => (value ? "visible" : "hidden"))
    .join(" ");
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
    expect(node.textContent).toBe("visible visible hidden visible hidden");
    act(() => registry.set(live, "cached"));
    expect(node.textContent).toBe("hidden hidden hidden hidden hidden");
  } finally {
    act(() => root.unmount());
    registry.dispose();
    vi.unstubAllGlobals();
  }
});
