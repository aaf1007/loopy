import type { AgentCursorPointer } from "@t3tools/client-runtime/preview/agent-cursor";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { installRecordingCursor } from "./RecordingCursor.ts";

let recording: ReturnType<typeof installRecordingCursor>;

const mark = () => document.querySelector<HTMLElement>("[data-agent-browser-cursor]")!;
const personCursor = () => document.querySelector<HTMLElement>("[data-t3code-recording-cursor]")!;
const pointer = (phase: AgentCursorPointer["phase"], action = "Klicken"): AgentCursorPointer => ({
  phase,
  x: 40,
  y: 50,
  sequence: 1,
  action,
});
const personMoves = () =>
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 70, clientY: 80 }));

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  // jsdom lays nothing out.
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
  window.matchMedia = (() => ({ matches: true })) as never;
  recording = installRecordingCursor(document, window);
});

afterEach(() => {
  recording.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("draws the agent's cursor with the label the app sent until the turn ends", () => {
  recording.followAgent(pointer("move"));
  expect(mark().style.opacity).toBe("1");
  expect(mark().style.transform).toBe("translate3d(40px, 50px, 0)");
  expect(mark().textContent).toBe("Klicken");

  recording.followAgent(pointer("hide"));
  expect(mark().style.opacity).toBe("0");
});

it("shows the agent's cursor or the person's, never both", () => {
  personMoves();
  expect(personCursor().style.display).toBe("block");

  recording.followAgent(pointer("move"));
  // The agent's own input moves the page's pointer as well.
  personMoves();
  expect(personCursor().style.display).toBe("none");

  recording.setController("human", { x: 70, y: 80 });
  expect(mark().style.opacity).toBe("0");
  expect(personCursor().style.display).toBe("block");
});

it("takes its colors from the app's theme, with a dark label in both", () => {
  const layer = document.querySelector<HTMLElement>("[data-t3code-recording-agent-cursor]")!;
  const theme = {
    background: "white",
    foreground: "black",
    popover: "rgb(30, 30, 30)",
    popoverForeground: "rgb(240, 240, 240)",
    primary: "rgb(1, 2, 3)",
    fontSans: "Inter",
  };
  recording.setTheme({ ...theme, colorScheme: "light" } as never);
  expect(layer.style.color).toBe("rgb(1, 2, 3)");
  expect(layer.style.getPropertyValue("--agent-cursor-label")).toBe("black");

  recording.setTheme({ ...theme, colorScheme: "dark" } as never);
  expect(layer.style.getPropertyValue("--agent-cursor-label")).toBe("rgb(30, 30, 30)");
  expect(layer.style.getPropertyValue("--agent-cursor-label-text")).toBe("rgb(240, 240, 240)");
});
