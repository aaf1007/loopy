import { RegistryContext } from "@effect/atom-react";
import { AtomRegistry } from "effect/reactivity";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { environmentThreadShells } from "../../state/threads";
import { makeThreadFixture } from "../../test-fixtures";
import { useUiStateStore } from "../../uiStateStore";
import { useProjectActivitySelector } from "./useProjectActivitySelector";

function ReadActivity() {
  const select = useProjectActivitySelector();
  return select(null).counts.approval;
}

it("reads only existing sidebar shell atoms and leaves visits untouched", () => {
  const shell = Object.freeze(makeThreadFixture({ hasPendingApprovals: true }));
  const registry = AtomRegistry.make({
    initialValues: [
      [environmentThreadShells.quietThreadShellsAtom, [shell]],
      [environmentThreadShells.delegatedUnderParentAtom, new Set()],
    ],
  });
  try {
    registry.get(environmentThreadShells.quietThreadShellsAtom);
    registry.get(environmentThreadShells.delegatedUnderParentAtom);
    const sidebarAtoms = new Set(registry.getNodes().keys());
    const before = useUiStateStore.getState();
    const result = renderToStaticMarkup(
      <RegistryContext.Provider value={registry}>
        <ReadActivity />
      </RegistryContext.Provider>,
    );
    expect(result).toBe("1");
    expect(useUiStateStore.getState()).toBe(before);
    expect(new Set(registry.getNodes().keys())).toEqual(sidebarAtoms);
  } finally {
    registry.dispose();
  }
});
