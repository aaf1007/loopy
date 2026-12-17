import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarHeaderSettings } from "./SidebarHeaderSettings";

const state = vi.hoisted(() => ({
  settings: undefined as UnifiedSettings | undefined,
  patches: [] as unknown[],
}));

vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useScopedSettings: (() => state.settings) as never,
  useUpdateScopedSettings: (() => (patch: unknown) => state.patches.push(patch)) as never,
}));
vi.mock(import("../../branding"), async (original) => ({
  ...(await original()),
  APP_STAGE_LABEL: "Preview",
}));

function setup(settings: Partial<UnifiedSettings>) {
  state.settings = { ...DEFAULT_UNIFIED_SETTINGS, ...settings };
  state.patches = [];
}

describe("SidebarHeaderSettings", () => {
  it("previews the chosen pair and saves picks from pointer, keyboard and reset", async () => {
    setup({ sidebarOtter: "bolt", sidebarScene: "aurora" });
    await using screen = await render(<SidebarHeaderSettings />);

    expect(
      screen.container
        .querySelector("[data-sidebar-header-preview]")
        ?.getAttribute("data-sidebar-header-preview"),
    ).toBe("aurora bolt");
    await expect.element(screen.getByRole("radio", { name: "Bolt" })).toBeChecked();
    await expect.element(screen.getByRole("radio", { name: "Aurora" })).toBeChecked();

    await screen.getByRole("radio", { name: "Pip" }).click();
    await userEvent.keyboard("{ArrowRight}");
    await screen.getByRole("button", { name: "Reset scene to default" }).click();

    expect(state.patches).toEqual([
      { sidebarOtter: "pip" },
      { sidebarOtter: "clover" },
      { sidebarScene: "golden-hour" },
    ]);
  });
});
