import { MOBILE_THEME_IDS } from "@t3tools/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";

import { contextChipAccent } from "../../lib/composerChipPresentation";
import {
  flattenThemeColor,
  getMobileThemeVariables,
  themeColorContrastRatio as contrast,
} from "../../lib/mobileTheme";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import { messageStatus, threadBubbleLooks } from "./message-bubble-look";
import {
  messageStatus as androidMessageStatus,
  threadBubbleLooks as androidThreadBubbleLooks,
} from "./message-bubble-look.android";

const themes = MOBILE_THEME_IDS.flatMap((themeId) =>
  (["light", "dark"] as const).map((appearance) => ({ themeId, appearance })),
);

function looksFor({ themeId, appearance }: (typeof themes)[number]) {
  const theme = getMobileThemeVariables(themeId, appearance);
  const base = {
    codeColor: theme["--color-md-code-text"],
    codeBlockBackgroundColor: theme["--color-md-code-bg"],
  } as NativeMarkdownTextStyle;
  const user = { nativeTextStyle: base, bubbleColor: "", actionColor: "" };
  return { theme, user, base, looks: threadBubbleLooks(theme, user, { nativeTextStyle: base }) };
}

describe("thread bubble colors", () => {
  it.each(themes)("reads on both bubbles in $themeId $appearance", (input) => {
    const { theme, looks } = looksFor(input);
    const { own } = looks;
    const ownText = own.nativeTextStyle;
    for (const color of [
      own.actionColor,
      own.labelColor!,
      ownText.color,
      ownText.linkColor,
      ownText.inlineCodeColor,
      ownText.fileTextColor,
      ownText.quoteMarkerColor,
    ]) {
      expect(contrast(color, own.bubbleColor)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(ownText.codeColor, ownText.codeBlockBackgroundColor)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrast(ownText.mutedColor, ownText.codeBlockBackgroundColor)).toBeGreaterThanOrEqual(
      4.5,
    );

    const agent = theme["--color-agent-bubble"];
    const reply = looks.reply.nativeTextStyle;
    for (const color of [reply.codeColor, reply.strongColor]) {
      expect(contrast(color, reply.codeBlockBackgroundColor)).toBeGreaterThanOrEqual(4.5);
    }
    for (const color of [reply.color, reply.linkColor, reply.inlineCodeColor]) {
      expect(contrast(color, agent)).toBeGreaterThanOrEqual(4.5);
    }
    const screen = flattenThemeColor(theme["--color-thread-canvas"], theme["--color-screen"]);
    expect(contrast(agent, screen)).toBeGreaterThanOrEqual(1.1);
    expect(contrast(agent, own.bubbleColor)).toBeGreaterThanOrEqual(1.05);

    for (const accent of ["#009c96", "#7f8793", "#e5484d"]) {
      for (const [style, surface] of [
        [ownText, own.bubbleColor],
        [reply, agent],
      ] as const) {
        const chip = contextChipAccent(accent, theme, style.color, style.chipSurfaceColor)!;
        expect(contrast(chip, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each(themes)(
    "uses the same readable bot and coding agent bubbles in $themeId $appearance",
    (input) => {
      const { theme, user, base } = looksFor(input);
      const mobile = threadBubbleLooks(theme, user, { nativeTextStyle: base }, input.themeId);
      const android = androidThreadBubbleLooks(
        theme,
        user,
        { nativeTextStyle: base },
        input.themeId,
      );
      expect(android).toEqual(mobile);
      const { own, reply } = mobile;
      if (input.themeId === "t3-code") {
        const dark = input.appearance === "dark";
        expect(own.bubbleColor).toBe(dark ? "#39393b" : "#272729");
        expect(reply.bubbleColor).toBe(dark ? "#212121" : "#efeff0");
      } else {
        expect(own.bubbleColor).toBe(theme["--color-foreground"]);
        expect(contrast(own.bubbleColor, reply.bubbleColor)).toBeGreaterThanOrEqual(4.5);
      }
      for (const bubble of [own, reply]) {
        const style = bubble.nativeTextStyle;
        for (const color of [
          style.color,
          style.strongColor,
          style.linkColor,
          style.inlineCodeColor,
        ]) {
          expect(contrast(color, bubble.bubbleColor)).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(style.codeColor, style.codeBlockBackgroundColor)).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    },
  );

  it("paints only the default theme's own messages blue", () => {
    for (const input of themes) {
      const { theme, looks } = looksFor(input);
      const isDefault = input.themeId === "t3-code";
      expect(looks.own.bubbleColor === "#0071f0").toBe(isDefault);
      expect(theme["--color-user-bubble"]).not.toBe("#0071f0");
      if (!isDefault) {
        expect(looks.own.bubbleColor).toBe(
          flattenThemeColor(theme["--color-user-bubble"], theme["--color-screen"]),
        );
      }
    }
  });

  it("leaves Android's message styles as they are", () => {
    const { theme, user, base } = looksFor(themes[0]!);
    const looks = androidThreadBubbleLooks(theme, user, { nativeTextStyle: base });
    expect(looks.own).toBe(user);
    expect(looks.reply.nativeTextStyle).toBe(base);
  });
});

describe("messageStatus", () => {
  const input = {
    own: true,
    newestOwn: true,
    delivery: "delivered",
    showsActions: false,
    time: "9:36",
    pendingLabel: "Pending",
    deliveredLabel: "Delivered",
  } as const;

  it("says Delivered under the newest own message only, and adds the time when tapped", () => {
    expect(messageStatus(input)).toBe("Delivered");
    expect(messageStatus({ ...input, showsActions: true })).toBe("Delivered · 9:36");
    expect(messageStatus({ ...input, newestOwn: false })).toBeNull();
    expect(messageStatus({ ...input, newestOwn: false, showsActions: true })).toBe("9:36");
  });

  it("never says Delivered before the server has the message", () => {
    expect(messageStatus({ ...input, delivery: "pending" })).toBe("Pending");
    expect(messageStatus({ ...input, delivery: "in-fold" })).toBeNull();
  });

  it("keeps the time under everyone else's messages, and under all of them on Android", () => {
    expect(messageStatus({ ...input, own: false })).toBe("9:36");
    expect(androidMessageStatus(input)).toBe("9:36");
    expect(androidMessageStatus({ ...input, delivery: "pending" })).toBe("Pending");
    expect(androidMessageStatus({ ...input, delivery: "in-fold" })).toBe("9:36");
  });
});
