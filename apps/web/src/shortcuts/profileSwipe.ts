import { hasHorizontalScroller } from "../lib/horizontalScroll";
import { cycleProjectProfile, profileInputBlocked } from "./projectProfileCommands";

const SWIPE_DISTANCE = 120;
const GESTURE_GAP_MS = 250;

export function registerProfileSwipe(sidebar: HTMLDivElement | null) {
  if (!sidebar) return;
  let lastWheel = -Infinity;
  let distance = 0;
  let vertical = 0;
  let ignored = false;
  let claimed = false;
  const onWheel = (event: WheelEvent) => {
    if (event.timeStamp - lastWheel > GESTURE_GAP_MS) {
      distance = 0;
      vertical = 0;
      ignored = false;
      claimed = false;
    }
    lastWheel = event.timeStamp;
    // Shift leaves ordinary browser and desktop history swipes alone. Latch the
    // whole wheel burst, including inertia and changes to the modifier mid-swipe.
    if (ignored) return;
    if (
      !event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.defaultPrevented ||
      event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL ||
      (!claimed && !event.cancelable)
    ) {
      ignored = true;
      return;
    }
    distance += event.deltaX;
    vertical += Math.abs(event.deltaY);
    if (
      Math.abs(distance) <= vertical * 2 ||
      (!claimed &&
        (profileInputBlocked(event.target) || hasHorizontalScroller(event.composedPath())))
    ) {
      ignored = true;
      return;
    }
    claimed = true;
    event.preventDefault();
    if (Math.abs(distance) < SWIPE_DISTANCE) return;
    ignored = true;
    if (!profileInputBlocked(event.target)) cycleProjectProfile(distance > 0 ? "next" : "previous");
  };
  sidebar.addEventListener("wheel", onWheel, { passive: false });
  const unsubscribe = window.desktopBridge?.onTrackpadScrollEnd?.(() => {
    lastWheel = -Infinity;
  });
  return () => {
    sidebar.removeEventListener("wheel", onWheel);
    unsubscribe?.();
  };
}
