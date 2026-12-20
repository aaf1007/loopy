// `event.target` stops at a shadow host; the composed path also reaches scrollers inside it.
export function hasHorizontalScroller(path: readonly EventTarget[]): boolean {
  for (const element of path) {
    if (!(element instanceof Element) || element.scrollWidth <= element.clientWidth) continue;
    const { overflowX } = getComputedStyle(element);
    if (overflowX !== "auto" && overflowX !== "scroll") continue;
    return true;
  }
  return false;
}
