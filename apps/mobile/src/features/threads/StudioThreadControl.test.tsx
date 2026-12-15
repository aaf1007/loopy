import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { StudioThreadControl } from "./StudioThreadControl";

const { Slot, navigate, choose, list, permissions } = vi.hoisted(() => ({
  Slot: ({ children }: { children?: ReactNode }) => children,
  navigate: vi.fn(),
  choose: vi.fn(),
  list: vi.fn(),
  permissions: { canChoose: true },
}));

vi.mock("react-native", () => ({
  View: Slot,
  ScrollView: Slot,
  Pressable: (props: {
    children: ReactNode;
    disabled?: boolean;
    accessibilityLabel?: string;
    onPress: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => permissions.canChoose }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Slot }));
vi.mock("../../components/ui/Sheet", () => ({ Sheet: Slot }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    studioPreferences: () => "prefs",
    workflowsLive: () => "runs",
    studioChoose: { permissionAtom: () => null },
    studioList: "list",
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (name: unknown) => (name === "list" ? list : choose),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (query: unknown) => ({
    data:
      query === "prefs"
        ? {
            projectDefault: "review",
            choice: { type: "default" },
            hasRuns: true,
            hasWorkflows: true,
            effective: { id: "review", name: "Review first", archived: false },
          }
        : query === "runs"
          ? {
              runs: [
                {
                  runId: "waiting",
                  status: "waiting",
                  studio: { projectId: "notes", threadId: "release" },
                },
              ],
              questions: [{ runId: "waiting" }],
            }
          : null,
  }),
}));

it("opens the pending review and changes the choice only in the current conversation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const environmentId = EnvironmentId.make("remote");
  const projectId = ProjectId.make("notes");
  const threadId = ThreadId.make("release");
  const screen = () => (
    <StudioThreadControl
      {...{ environmentId, projectId, threadId }}
      enabled
      contentMaxWidth={undefined}
    />
  );
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (item) => item.getAttribute("aria-label") === label || item.textContent === label,
    )!;
  list.mockResolvedValue({
    _tag: "Success",
    value: [
      { id: "review", name: "Review first" },
      { id: "plan", name: "Draft a plan" },
      { id: "old", name: "Archived", archived: true },
    ],
  });
  choose.mockResolvedValue({ _tag: "Success" });
  try {
    await act(async () => root.render(screen()));
    expect(button("Choose workflow").textContent).toBe("Review first");
    expect(button("View workflow run").textContent).toBe("Needs you");
    await act(async () => button("View workflow run").click());
    expect(navigate).toHaveBeenCalledWith("WorkflowRun", { environmentId, runId: "waiting" });
    for (const [label, choice] of [
      ["Draft a plan", { type: "workflow", id: "plan" }],
      ["No workflow", { type: "none" }],
      ["Use project default", { type: "default" }],
    ] as const) {
      await act(async () => button("Choose workflow").click());
      expect(list).toHaveBeenCalledWith({ environmentId, input: { projectId } });
      expect(button("Archived")).toBeUndefined();
      await act(async () => button(label).click());
      expect(choose).toHaveBeenLastCalledWith({
        environmentId,
        input: { projectId, threadId, choice },
      });
      expect(button("Draft a plan")).toBeUndefined();
    }
    permissions.canChoose = false;
    await act(async () => root.render(screen()));
    await act(async () => button("Choose workflow").click());
    expect(button("No workflow").disabled).toBe(true);
    expect(button("Draft a plan").disabled).toBe(true);
    expect(choose).toHaveBeenCalledTimes(3);
  } finally {
    permissions.canChoose = true;
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
