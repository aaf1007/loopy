import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import loopyIconDark from "../../../../../assets/loopy/illustrated/app-icon-dark.svg";
import loopyIconLight from "../../../../../assets/loopy/illustrated/app-icon-light.svg";
import mascot from "../../../../../assets/loopy/illustrated/mascot.webp";
import pip from "../../../../../assets/loopy/illustrated/otters/pip.webp";
import previewGoldenHour from "../../../../../assets/loopy/illustrated/preview-golden-hour.svg";
import previewKelpBay from "../../../../../assets/loopy/illustrated/preview-kelp-bay.svg";
import "~/index.css";
import { act, render } from "../../../test/render";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { getThemeSnapshot, setAppearanceMode, setTheme } from "../../hooks/useTheme";
import { useUiStateStore } from "../../uiStateStore";
import { ProfileAppearanceSettings } from "../settings/ProfileAppearanceSettings";
import { resolveThreadSidebarMinimumWidth } from "../threadSidebarWidth";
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

function createProfiles() {
  const { work, home } = projectProfileFixtures();
  const { dispatchProjectProfile: dispatch } = useUiStateStore.getState();
  dispatch({ type: "create", profile: work });
  dispatch({ type: "create", profile: home });
  dispatch({ type: "select", id: work.id });
  return {
    work,
    home,
    dispatch,
    [Symbol.dispose]() {
      dispatch({ type: "delete", id: work.id });
      dispatch({ type: "delete", id: home.id });
      setAppearanceMode("system");
    },
  };
}

describe("sidebar header art", () => {
  it("previews and cancels in this window, saves overrides and resets one field", async () => {
    await page.viewport(1280, 900);
    await using _theme = await selectTheme("iris");
    using profiles = createProfiles();
    const { work, home, dispatch } = profiles;
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    await using screen = await render(
      <SidebarProvider>
        <div
          data-header-test
          className="shrink-0"
          style={{ width: resolveThreadSidebarMinimumWidth(0) }}
        >
          <SidebarChromeHeader isElectron={false} />
        </div>
        <ProfileAppearanceSettings />
      </SidebarProvider>,
    );
    const header = screen.container.querySelector<HTMLElement>("[data-header-test]")!;
    const root = document.documentElement;
    const pick = async (name: string, option: string) => {
      await screen.getByRole("combobox", { name }).click();
      await page.getByRole("option", { name: option, exact: true }).click();
    };
    const save = screen.getByRole("button", { name: "Save changes" });
    await pick("Theme", "Ocean");
    await pick("Otter", "Pip");
    expect(root.dataset.themeId).toBe("ocean");
    expect(imageSources(header, "a img")).toEqual([pip]);
    expect(useUiStateStore.getState().projectProfiles).toEqual([work, home]);
    await screen.getByRole("button", { name: "Cancel" }).click();
    expect(root.dataset.themeId).toBe("iris");
    expect(imageSources(header, "a img")).toEqual([mascot]);

    await pick("Theme", "Grove");
    await pick("Accent", "Ember");
    await pick("Otter", "Pip");
    await pick("Scene", "Kelp bay");
    await save.click();
    expect(useUiStateStore.getState().projectProfiles).toEqual([
      {
        ...work,
        appearance: {
          theme: "grove",
          accent: "ember",
          sidebarOtter: "pip",
          sidebarScene: "kelp-bay",
        },
      },
      home,
    ]);
    expect(root.dataset.themeId).toBe("grove");
    expect(root.dataset.profileAccent).toBe("true");
    expect(imageSources(header, ".sidebar-stage-backdrop img")).toEqual([previewKelpBay]);
    expect(header.clientWidth).toBe(resolveThreadSidebarMinimumWidth(0));
    expect(header.scrollWidth).toBe(header.clientWidth);
    const brand = screen.getByRole("link", { name: "Loopy home" });
    await expect.element(brand).toBeVisible();
    await userEvent.keyboard("{Tab}");
    await expect.element(brand).toHaveFocus();
    expect(getComputedStyle(brand.element()).boxShadow).not.toBe("none");
    expect(
      header
        .getAnimations({ subtree: true })
        .some((animation) => animation.effect?.getTiming().iterations === Infinity),
    ).toBe(false);

    await pick("Otter", "Use default");
    await save.click();
    expect(imageSources(header, "a img")).toEqual([mascot]);
    expect(imageSources(header, ".sidebar-stage-backdrop img")).toEqual([previewKelpBay]);
    await pick("Theme", "Ocean");
    await act(() => dispatch({ type: "select", id: null }));
    expect(root.dataset.themeId).toBe("iris");
    expect(root.dataset.profileAccent).toBeUndefined();
    expect(imageSources(header, ".sidebar-stage-backdrop img")).toEqual([previewGoldenHour]);
    await expect.element(save).not.toBeInTheDocument();
    await act(() => dispatch({ type: "select", id: work.id }));
    expect(root.dataset.themeId).toBe("grove");
    await screen.getByRole("button", { name: "Reset all" }).click();
    await save.click();
    expect(root.dataset.themeId).toBe("iris");
    expect(useUiStateStore.getState().projectProfiles).toEqual([work, home]);
    expect(localStorage.getItem("t3code:theme")).toBe("iris");

    await pick("Theme", "Loopy");
    expect(root.dataset.themeId).toBeUndefined();
    const stockPrimary = getComputedStyle(root).getPropertyValue("--primary");
    await pick("Accent", "Ember");
    const action = root.style.getPropertyValue("--app-theme-message-action");
    expect(action).not.toBe(stockPrimary);
    expect(getComputedStyle(root).getPropertyValue("--primary")).toBe(action);
    await screen.unmount();
    expect(root.dataset.themeId).toBe("iris");
    expect(root.dataset.profileAccent).toBeUndefined();
  });

  it("falls back on artwork failures, missing palettes and deletion during a preview", async () => {
    await using _theme = await selectTheme("grove");
    using profiles = createProfiles();
    using _harbor = installHarborTheme();
    const { work, home, dispatch } = profiles;
    dispatch({
      type: "set-appearance",
      id: work.id,
      appearance: {
        theme: "harbor",
        sidebarOtter: "pip",
        sidebarScene: "kelp-bay",
      },
    });
    dispatch({
      type: "set-appearance",
      id: home.id,
      appearance: {
        theme: "ocean",
        accent: "removed",
        sidebarOtter: "retired",
        sidebarScene: "unknown",
      },
    });
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    await using screen = await render(
      <SidebarProvider>
        <SidebarChromeHeader isElectron />
        <ProfileAppearanceSettings />
      </SidebarProvider>,
    );
    const root = document.documentElement;
    const header = screen.container.querySelector<HTMLElement>(".drag-region")!;
    await act(() => {
      header.querySelector("a img")!.dispatchEvent(new Event("error"));
      header.querySelector(".sidebar-stage-backdrop img")!.dispatchEvent(new Event("error"));
      setAppearanceMode("dark");
    });
    expect(imageSources(header, "a img")).toEqual([mascot]);
    expect(header.querySelector("[data-stage-art=nightly]")).not.toBeNull();
    expect(getThemeSnapshot()).toMatchObject({ theme: "harbor", resolvedTheme: "light" });
    expect(getThemeSnapshot("global")).toMatchObject({ theme: "grove", resolvedTheme: "dark" });
    await act(() => removeCustomThemes(["harbor"]));
    expect(root.dataset.themeId).toBe("grove");
    expect(root.classList.contains("dark")).toBe(true);
    await act(() => dispatch({ type: "select", id: home.id }));
    expect(root.dataset.themeId).toBe("ocean");
    expect(root.dataset.profileAccent).toBeUndefined();
    expect(imageSources(header, ".sidebar-stage-backdrop img")).toEqual([previewGoldenHour]);
    expect(imageSources(header, "a img")).toEqual([mascot]);
    await act(() => setAppearanceMode("light"));
    expect(root.classList.contains("dark")).toBe(false);
    const picker = screen.getByRole("combobox", { name: "Theme" });
    await picker.click();
    await userEvent.keyboard("iris{Enter}");
    await expect.element(picker).toHaveFocus();
    expect(root.dataset.themeId).toBe("iris");
    await act(() => dispatch({ type: "delete", id: home.id }));
    expect(root.dataset.themeId).toBe("grove");
    expect(useUiStateStore.getState().activeProjectProfileId).toBeNull();
  });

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
