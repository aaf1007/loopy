import { converter } from "culori/fn";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import {
  applyThemeColorPreview,
  applyThemePalette,
  BITMAP_THEME,
  getStandardPaintedThemeColors,
  getThemeColorsForMode,
  installCustomTheme,
  parseThemeFile,
  removeCustomTheme,
  THEME_FILE_VERSION,
} from "./themePalette";

const toRgb = converter("rgb");

function paintedChannels(variable: string, canvas: readonly number[] = [0, 0, 0]): number[] {
  const probe = document.createElement("div");
  probe.style.backgroundColor = `var(${variable})`;
  document.body.append(probe);
  try {
    const color = toRgb(getComputedStyle(probe).backgroundColor)!;
    const alpha = color.alpha ?? 1;
    return [color.r, color.g, color.b].map(
      (channel, index) => (channel * alpha + (canvas[index]! / 255) * (1 - alpha)) * 255,
    );
  } finally {
    probe.remove();
  }
}

describe("standard painted theme colors", () => {
  it("match the chip surfaces index.css paints", () => {
    const root = document.documentElement;
    try {
      for (const appearance of ["light", "dark"] as const) {
        root.classList.toggle("dark", appearance === "dark");
        const colors = getStandardPaintedThemeColors(appearance);
        const canvas = paintedChannels("--background");
        for (const [variable, role] of [
          ["--background", "canvas"],
          ["--card", "surface"],
          ["--surface-raised", "surfaceRaised"],
          ["--message-surface", "messageSurface"],
        ] as const) {
          const expected = toRgb(colors[role])!;
          const painted = paintedChannels(variable, canvas);
          [expected.r, expected.g, expected.b].forEach((channel, index) => {
            expect(Math.abs(channel * 255 - painted[index]!), `${appearance} ${role}`).toBeLessThan(
              1.5,
            );
          });
        }
      }
    } finally {
      root.classList.remove("dark");
    }
  });
});

describe("theme dither", () => {
  it("paints nothing for built-in, custom, stock and preview themes, even ones that carry a dither", () => {
    // The retired dither drew its pattern on a canvas, synchronously, on every theme change.
    using getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    const legacy = installCustomTheme(
      parseThemeFile({
        version: THEME_FILE_VERSION,
        name: "Legacy dither",
        appearance: "dark",
        colors: { canvas: "#101418" },
        dither: { pattern: "dots", strength: 100, motion: true, surfaces: ["canvas", "panels"] },
      }),
    );
    using _restore = {
      [Symbol.dispose]: () => {
        removeCustomTheme(legacy.id);
        applyThemePalette("light", "light");
      },
    };

    applyThemePalette(BITMAP_THEME.id, "light");
    applyThemePalette(legacy.id, "dark");
    applyThemePalette("light", "light");
    applyThemeColorPreview(getThemeColorsForMode(legacy, "dark")!, "dark");

    expect(getContext).not.toHaveBeenCalled();
  });
});
