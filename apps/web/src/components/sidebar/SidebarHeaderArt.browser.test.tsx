import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";

import loopyIconDark from "../../../../../assets/loopy/illustrated/app-icon-dark.svg";
import loopyIconLight from "../../../../../assets/loopy/illustrated/app-icon-light.svg";
import mascot from "../../../../../assets/loopy/illustrated/mascot.webp";
import pip from "../../../../../assets/loopy/illustrated/otters/pip.webp";
import previewGoldenHour from "../../../../../assets/loopy/illustrated/preview-golden-hour.svg";
import previewKelpBay from "../../../../../assets/loopy/illustrated/preview-kelp-bay.svg";
import "~/index.css";
import { act, render } from "../../../test/render";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { setTheme } from "../../hooks/useTheme";
import {
  THEME_FILE_VERSION,
  installCustomTheme,
  parseThemeFile,
  removeCustomThemes,
} from "../../themePalette";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeHeader } from "./SidebarChrome";

vi.mock(import("../../branding"), async (original) => ({
  ...(await original()),
  APP_STAGE_LABEL: "Preview",
}));

async function selectTheme(theme: string): Promise<AsyncDisposable> {
  await act(() => setTheme(theme));
  return {
    async [Symbol.asyncDispose]() {
      await act(() => setTheme("system"));
    },
  };
}

function installHarborTheme(): Disposable {
  installCustomTheme(
    parseThemeFile({
      version: THEME_FILE_VERSION,
      id: "harbor",
      name: "Harbor",
      appearance: "light",
      colors: { canvas: "#f4efe6", accent: "#2f6f73" },
    }),
  );
  return { [Symbol.dispose]: () => removeCustomThemes(["harbor"]) };
}

function renderHeader(settings: Partial<ClientSettings> = {}) {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, ...settings });
  return render(
    <SidebarProvider>
      <SidebarChromeHeader isElectron />
    </SidebarProvider>,
  );
}

function imageSources(container: HTMLElement, selector: string) {
  return Array.from(container.querySelectorAll(selector), (image) => image.getAttribute("src"));
}

describe("sidebar header art", () => {
  it("keeps the Preview otter and sunset on themes without built-in artwork", async () => {
    using _harbor = installHarborTheme();

    for (const theme of ["carbon", "harbor"]) {
      await using _theme = await selectTheme(theme);
      await using screen = await renderHeader();

      expect(imageSources(screen.container, ".sidebar-stage-backdrop img")).toEqual([
        previewGoldenHour,
      ]);
      expect(imageSources(screen.container, "a img")).toEqual([mascot]);
      expect(screen.container.querySelector("[data-environment-identification]")).toBeNull();
    }
  });

  it("draws the chosen otter and scene, or the app icon", async () => {
    await using _theme = await selectTheme("otter");
    {
      await using screen = await renderHeader({ sidebarOtter: "pip", sidebarScene: "kelp-bay" });
      expect(imageSources(screen.container, ".sidebar-stage-backdrop img")).toEqual([
        previewKelpBay,
      ]);
      expect(imageSources(screen.container, "a img")).toEqual([pip]);
    }

    await using screen = await renderHeader({ sidebarOtter: "icon" });
    expect(imageSources(screen.container, "a img")).toEqual([loopyIconLight, loopyIconDark]);
  });

  it("falls back when the chosen artwork cannot load", async () => {
    await using _theme = await selectTheme("otter");
    await using screen = await renderHeader({ sidebarOtter: "pip", sidebarScene: "kelp-bay" });
    await act(() => {
      screen.container.querySelector("a img")!.dispatchEvent(new Event("error"));
      screen.container
        .querySelector(".sidebar-stage-backdrop img")!
        .dispatchEvent(new Event("error"));
    });
    expect(imageSources(screen.container, "a img")).toEqual([mascot]);
    expect(screen.container.querySelector("[data-stage-art=nightly]")).not.toBeNull();
  });

  it("keeps Nightly art when Nightly artwork is chosen", async () => {
    await using _theme = await selectTheme("carbon");
    await using screen = await renderHeader({
      environmentIdentificationMode: "nightly-artwork",
      sidebarScene: "aurora",
    });

    expect(screen.container.querySelector(".sidebar-stage-backdrop svg")).not.toBeNull();
    expect(imageSources(screen.container, ".sidebar-stage-backdrop img")).toEqual([]);
  });
});
