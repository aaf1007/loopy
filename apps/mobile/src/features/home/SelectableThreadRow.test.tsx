import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { act, Profiler, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Pressable: (props: {
    readonly accessibilityLabel: string;
    readonly accessibilityState: { readonly checked: boolean };
    readonly disabled: boolean;
    readonly onPress: () => void;
  }) => (
    <button
      role="checkbox"
      aria-label={props.accessibilityLabel}
      aria-checked={props.accessibilityState.checked}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: (environmentId: string) => environmentId !== "read-only",
}));

import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { makeThreadShellFixture } from "../../test-fixtures";
import { SelectableThreadRow } from "./SelectableThreadRow";
import { endThreadSelection, startThreadSelection, toggleThreadSelected } from "./thread-selection";

const makeThread = (environmentId: string, id: string) =>
  makeThreadShellFixture({
    environmentId: EnvironmentId.make(environmentId),
    id: ThreadId.make(id),
    title: id,
  });

it("renders only the toggled row, and never the thread rows inside", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const threads = [
    makeThread("laptop", "a"),
    makeThread("laptop", "b"),
    makeThread("read-only", "c"),
  ];
  let renders: string[] = [];
  const record = (id: string) => renders.push(id);
  const container = document.createElement("div");
  const root = createRoot(container);
  const checkboxes = () =>
    [...container.querySelectorAll("button")].map(
      (box) =>
        `${box.getAttribute("aria-label")} ${box.disabled ? "disabled" : box.getAttribute("aria-checked")}`,
    );
  try {
    act(() =>
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          {threads.map((thread) => (
            <Profiler key={thread.id} id={thread.title} onRender={record}>
              <SelectableThreadRow thread={thread}>
                <Profiler id={`${thread.title} inner`} onRender={record}>
                  <span>{thread.title}</span>
                </Profiler>
              </SelectableThreadRow>
            </Profiler>
          ))}
        </RegistryContext.Provider>,
      ),
    );
    expect(checkboxes()).toEqual([]);

    renders = [];
    act(() => startThreadSelection(scopedThreadKey(threads[0]!.environmentId, threads[0]!.id)));
    expect(checkboxes()).toEqual(["a true", "b false", "c disabled"]);
    expect(renders).toEqual(["a", "b", "c"]);

    renders = [];
    act(() => container.querySelectorAll("button")[1]!.click());
    expect(checkboxes()).toEqual(["a true", "b true", "c disabled"]);
    expect(renders).toEqual(["b"]);

    // A row picked before its connection lost access can still be unpicked.
    act(() => toggleThreadSelected(scopedThreadKey(threads[2]!.environmentId, threads[2]!.id)));
    expect(checkboxes()[2]).toBe("c true");
    act(() => container.querySelectorAll("button")[2]!.click());
    expect(checkboxes()[2]).toBe("c disabled");

    renders = [];
    act(() => endThreadSelection());
    expect(checkboxes()).toEqual([]);
    expect(renders).toEqual(["a", "b", "c"]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
