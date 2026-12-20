import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { describe, expect, it } from "vite-plus/test";
import { useUiStateStore } from "../uiStateStore";
import { cycleProjectProfile } from "./projectProfileCommands";

describe("profile cycling", () => {
  it.each([1, 2, 7])(
    "wraps through All projects and %i saved profiles in both directions",
    (count) => {
      const { work } = projectProfileFixtures();
      const profiles = Array.from({ length: count }, (_, index) => ({
        ...work,
        id: String(index),
        name: `Profile ${index}`,
      }));
      useUiStateStore.setState({
        projectProfiles: profiles,
        activeProjectProfileId: null,
        recentProjectProfileIds: [null],
      });
      const ids = profiles.map(({ id }) => id);
      for (const direction of ["next", "previous"] as const) {
        const sequence = [...(direction === "next" ? ids : ids.toReversed()), null];
        for (const id of [...sequence, ...sequence]) {
          cycleProjectProfile(direction);
          expect(useUiStateStore.getState().activeProjectProfileId).toBe(id);
        }
        expect(useUiStateStore.getState().recentProjectProfileIds).toEqual(sequence.toReversed());
      }
    },
  );
});
