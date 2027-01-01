import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { ReplyComparison, replyComparison } from "./ReplyComparison";

vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useWindowDimensions: () => ({ fontScale: 1 }),
  Pressable: ({
    accessibilityState,
    children,
    onPress,
  }: {
    accessibilityState: { selected: boolean };
    children: ReactNode;
    onPress: () => void;
  }) => (
    <button type="button" aria-pressed={accessibilityState.selected} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

const pair = '![Before](old.png "With notes")\n![After](/cue/new.png "Subtitles only")';

it("defaults to the corrected frame and hands only the selected image to the normal viewer", () => {
  const comparison = replyComparison("Fixed.\n\n" + pair, "/cue");
  if (!comparison) throw new Error("Expected both local frames");
  expect(comparison.text).toBe("Fixed.");
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    act(() =>
      root.render(
        <ReplyComparison
          comparison={comparison}
          renderImage={({ alt, href }) => <span data-path={href}>{alt}</span>}
        />,
      ),
    );
    const [before, after] = node.querySelectorAll("button");
    const selected = () => node.querySelector("button[aria-pressed=true]")?.textContent;
    const path = () => node.querySelector("[data-path]")?.getAttribute("data-path");
    expect(selected()).toBe("After");
    expect(path()).toBe("/cue/new.png");
    expect(node.textContent).toContain("Subtitles only");
    expect(node.textContent).not.toContain("With notes");
    act(() => before!.click());
    expect(selected()).toBe("Before");
    expect(path()).toBe("old.png");
    expect(node.textContent).toContain("With notes");
    act(() => after!.click());
    expect(path()).toBe("/cue/new.png");
  } finally {
    act(() => root.unmount());
  }
});

it.each([
  pair,
  "Sample\n```md\n" + pair,
  "Fixed.\n\n" + pair.replace("old.png", "https://example.com/old.png"),
  "Fixed.\n\n" + pair.replace("old.png", "../private.png"),
  "Fixed.\n\n" + pair.replace("old.png", "/cue/new.png"),
  "Fixed.\n\n" + pair.replace("After", "Notes"),
  "Fixed.\n\n" + pair + "\nOther text",
])("leaves ordinary Markdown alone (%s)", (markdown) => {
  expect(replyComparison(markdown, "/cue")).toBeUndefined();
});
