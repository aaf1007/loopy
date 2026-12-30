export const THREAD_SIDEBAR_WIDTH_STORAGE_KEY = "chat_thread_sidebar_width";
const THREAD_SIDEBAR_DEFAULT_WIDTH = 278;
const THREAD_SIDEBAR_MIN_WIDTH = 10 * 16;
export const THREAD_MAIN_CONTENT_MIN_WIDTH = 40 * 16;

export function messengerRailWidth(viewportWidth: number) {
  const compact = viewportWidth <= 860;
  const minimum = compact ? 198 : 214;
  return {
    minimum,
    preferred: compact ? 214 : Math.round(Math.min(296, Math.max(226, viewportWidth * 0.224))),
    maximum: Math.max(minimum, viewportWidth - 420),
  };
}

/** `controlsWidth` is the header up to its content: window controls, sidebar toggle and gap. */
export function resolveThreadSidebarMinimumWidth(controlsWidth: number): number {
  return Math.max(THREAD_SIDEBAR_MIN_WIDTH, Math.ceil(controlsWidth));
}

/** Until a width is chosen, the sidebar fits its whole header, as it always has. */
export function resolveThreadSidebarDefaultWidth(headerWidth: number): number {
  return Math.max(THREAD_SIDEBAR_DEFAULT_WIDTH, Math.ceil(headerWidth));
}

export function resolveThreadSidebarMaximumWidth(
  viewportWidth: number,
  minimumWidth = THREAD_SIDEBAR_MIN_WIDTH,
): number {
  return Math.max(minimumWidth, Math.floor(viewportWidth) - THREAD_MAIN_CONTENT_MIN_WIDTH);
}

export function clampThreadSidebarWidth(
  width: number,
  minimumWidth: number,
  maximumWidth: number,
): number {
  return Math.min(maximumWidth, Math.max(minimumWidth, width));
}
