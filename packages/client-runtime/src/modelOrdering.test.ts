import { describe, expect, it } from "vite-plus/test";

import {
  groupModelsForDisplay,
  moveModelInGroup,
  withUnreportedFavorites,
} from "./modelOrdering.ts";

const model = (slug: string, isCustom = false) => ({ slug, isCustom });

const preferences = {
  favoriteModels: new Set(["sol"]),
  hiddenModels: new Set(["luna", "mine"]),
};
const listed = groupModelsForDisplay(
  [model("luna"), model("astra"), model("sol"), model("mine", true), model("new")],
  { ...preferences, modelOrder: ["mine", "luna", "astra", "sol"] },
);

describe("model settings list", () => {
  it("puts favorites first and hidden models last, and never hides a custom model", () => {
    expect(listed.map((entry) => entry.slug)).toEqual(["sol", "mine", "astra", "new", "luna"]);
  });

  it.each([
    { slug: "astra", direction: -1 as const, expected: ["sol", "astra", "mine", "new", "luna"] },
    { slug: "astra", direction: 1 as const, expected: ["sol", "mine", "new", "astra", "luna"] },
    // The neighbor is in another group, so the move would not change where the row shows.
    { slug: "mine", direction: -1 as const, expected: null },
    { slug: "new", direction: 1 as const, expected: null },
    { slug: "sol", direction: -1 as const, expected: null },
    { slug: "luna", direction: 1 as const, expected: null },
    { slug: "missing", direction: 1 as const, expected: null },
  ])("moves $slug by $direction, keeping every model in the order", (move) => {
    expect(moveModelInGroup(listed, preferences, move.slug, move.direction)).toEqual(move.expected);
  });

  it("lists a favorite the provider stopped reporting", () => {
    const reported = { slug: "sol", name: "Sol", isCustom: false, capabilities: null };
    expect(
      withUnreportedFavorites([reported], ["retired", "sol"]).map((entry) => entry.slug),
    ).toEqual(["sol", "retired"]);
  });
});
