import { expect, it, vi } from "vite-plus/test";

const ENVIRONMENT_ID = "environment-1";
const MCP_THREAD_ID = "mcp:7b5c0f3e-2a41-4c8e-9d6b-1f2e3a4b5c6d";

vi.mock("react-native", () => ({
  AppState: { addEventListener: vi.fn() },
  Dimensions: { get: () => ({ width: 1180, height: 820 }) },
  Platform: { OS: "ios" },
}));
vi.mock("../../../persistence/imperative", () => ({
  loadPreferences: async () => ({
    workspaceSelections: { threads: { environmentId: ENVIRONMENT_ID, threadId: MCP_THREAD_ID } },
  }),
  savePreferencesPatch: async () => undefined,
}));
vi.mock("../../../native/native-layout-metrics", () => ({
  currentNativeLayoutMetrics: () => null,
  firstNativeLayoutMetrics: async () => null,
}));
vi.mock("../../../native/NativeWorkspaceColumns", () => ({
  NATIVE_METRICS_TIMEOUT_MS: 0,
  nativeWorkspaceColumnsSupportedFor: () => true,
}));
vi.mock("../../../lib/layout", () => ({ deriveLayout: () => ({ usesSplitView: true }) }));
// The environment catalog and the chat's snapshot have not loaded yet, as on a cold start.
vi.mock("../../../connection/catalog", () => ({
  environmentCatalog: { catalogValueAtom: { isReady: false } },
}));
vi.mock("../../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../../state/atom-registry", () => ({
  appAtomRegistry: { get: (atom: unknown) => atom },
}));
vi.mock("../../../state/threads", () => ({
  environmentThreadShells: {},
  startOpeningEnvironmentThread: vi.fn(),
  threadEnvironment: { snapshotAtom: () => undefined },
}));

import { launchWorkspaceThread } from "./workspace-selection-store";

it("restores a remembered chat with reserved characters offline only on an ordinary launch", async () => {
  expect(await launchWorkspaceThread(() => true)).toBeNull();
  expect(await launchWorkspaceThread(() => false)).toEqual({
    environmentId: ENVIRONMENT_ID,
    threadId: MCP_THREAD_ID,
  });
});
