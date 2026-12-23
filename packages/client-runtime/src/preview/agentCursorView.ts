// @effect-diagnostics globalTimers:off - This DOM view also runs in WebViews and guest pages, without an Effect runtime.
import {
  AGENT_CURSOR_PATH,
  type AgentCursorLanded,
  type AgentCursorPoint,
  agentCursorPlacement,
  createAgentCursorFlight,
} from "@t3tools/shared/agentCursor";

/** In page CSS px. */
export interface AgentCursorPointer extends AgentCursorPoint {
  readonly phase: "move" | "click" | "hide";
  readonly sequence: number;
  /** Absent when the server neither waits for an arrival nor says when the turn ends. */
  readonly action?: string;
}

export interface AgentCursorView {
  readonly apply: (pointer: AgentCursorPointer) => void;
  /** Puts the cursor back over its point after `project` started answering differently. */
  readonly relayout: () => void;
  readonly hide: () => void;
  readonly dispose: () => void;
}

/** From page CSS px to those of a box that shows the whole page, letterboxed. */
export function containedPagePoint(
  point: AgentCursorPoint,
  page: { readonly width: number; readonly height: number },
  box: { readonly clientWidth: number; readonly clientHeight: number },
): AgentCursorPoint {
  const scale = Math.min(box.clientWidth / page.width, box.clientHeight / page.height);
  return {
    x: (box.clientWidth - page.width * scale) / 2 + point.x * scale,
    y: (box.clientHeight - page.height * scale) / 2 + point.y * scale,
  };
}

const SVG = "http://www.w3.org/2000/svg";
const UNTIMED_HIDE_MS = 2_000;

/** Page styles reach this DOM in recordings, so every element starts from initial values. */
function styled<E extends HTMLElement | SVGSVGElement>(
  element: E,
  style: Partial<CSSStyleDeclaration>,
): E {
  element.style.setProperty("all", "initial");
  Object.assign(element.style, {
    position: "absolute",
    color: "inherit",
    fontFamily: "inherit",
    ...style,
  });
  return element;
}

function createMark(document: Document) {
  const root = styled(document.createElement("div"), {
    left: "0",
    top: "0",
    width: "0",
    height: "0",
    opacity: "0",
    pointerEvents: "none",
  });
  root.setAttribute("aria-hidden", "true");
  root.setAttribute("data-agent-browser-cursor", "");
  const ring = styled(document.createElement("div"), {
    left: "-14.5px",
    top: "-14.5px",
    width: "29px",
    height: "29px",
    boxSizing: "border-box",
    opacity: "0",
    borderRadius: "50%",
    border: "1.5px solid currentColor",
    background: "color-mix(in srgb, currentColor 13%, transparent)",
  });
  const arrow = styled(document.createElementNS(SVG, "svg"), {
    left: "-2px",
    top: "-2px",
    width: "22px",
    height: "24px",
    overflow: "visible",
    transformOrigin: "2px 2px",
    filter:
      "drop-shadow(0 1px 1.5px rgb(0 0 0 / 36%)) drop-shadow(0 0 4px color-mix(in srgb, currentColor 26%, transparent))",
  });
  arrow.setAttribute("viewBox", "0 0 22 24");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", AGENT_CURSOR_PATH);
  Object.assign(path.style, {
    fill: "currentColor",
    stroke: "white",
    strokeWidth: "1.65",
    strokeLinejoin: "round",
  });
  arrow.append(path);
  const label = styled(document.createElement("div"), {
    display: "none",
    padding: "3px 8px",
    borderRadius: "5px",
    color: "var(--agent-cursor-label-text)",
    background: "var(--agent-cursor-label)",
    boxShadow: "0 0 0 1px rgb(255 255 255 / 14%), 0 3px 10px rgb(0 0 0 / 13%)",
    fontSize: "11px",
    fontWeight: "580",
    lineHeight: "1.35",
    whiteSpace: "nowrap",
  });
  root.append(ring, arrow, label);
  return { root, ring, arrow, label };
}

/**
 * Draws the agent's cursor over `parent`, a positioned box, in the parent's CSS px.
 * The arrow takes the parent's text color; the label takes `--agent-cursor-label` and
 * `--agent-cursor-label-text`.
 */
export function mountAgentCursor(
  parent: HTMLElement,
  options: {
    /** Page CSS px to the parent's CSS px, or null while no page is on screen. */
    readonly project: (point: AgentCursorPoint) => AgentCursorPoint | null;
    readonly label: (action: string) => string | null;
    /** Answers every "move" that carries an action, once. */
    readonly onArrived: (sequence: number, drawn: boolean) => void;
  },
): AgentCursorView {
  const document = parent.ownerDocument;
  const window = document.defaultView!;
  const mark = createMark(document);
  parent.append(mark.root);
  let pointer: AgentCursorPointer | null = null;
  let shown = false;
  let ringOnLanding = false;
  let labelWidth = 0;
  let surface = { width: parent.clientWidth, height: parent.clientHeight };
  let untimedHide: ReturnType<typeof setTimeout> | undefined;

  const flight = createAgentCursorFlight({
    now: () => performance.now(),
    requestFrame: (run) => window.requestAnimationFrame(run),
    cancelFrame: (id) => window.cancelAnimationFrame(id),
    draw: (pose) => {
      const placed = agentCursorPlacement(pose, surface, labelWidth);
      mark.root.style.transform = `translate3d(${placed.x}px, ${placed.y}px, 0)`;
      mark.arrow.style.transform = `rotate(${pose.turn}deg) scale(${pose.scaleX}, ${pose.scaleY})`;
      mark.label.style.left = placed.labelLeft ? "auto" : "15px";
      mark.label.style.right = placed.labelLeft ? "8px" : "auto";
      mark.label.style.top = placed.labelAbove ? "-25px" : "17px";
    },
  });

  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const setLabel = (text: string | null) => {
    if ((mark.label.textContent || null) === text) return;
    mark.label.textContent = text;
    mark.label.style.display = text === null ? "none" : "block";
    labelWidth = mark.label.offsetWidth;
  };

  const paintShown = (placed: boolean) => {
    mark.root.style.transition = reducedMotion() ? "none" : "opacity 150ms ease-out";
    mark.root.style.opacity = shown && placed ? "1" : "0";
  };

  const showRing = () => {
    if (reducedMotion()) return;
    mark.ring.animate(
      [
        { opacity: 0.6, transform: "scale(.35)" },
        { opacity: 0, transform: "scale(1.42)" },
      ],
      { duration: 360, easing: "ease-out" },
    );
  };

  const goTo = (point: AgentCursorPoint, landed: AgentCursorLanded) => {
    const target = options.project(point);
    paintShown(target !== null);
    if (!target || document.hidden) {
      if (target) flight.place(target, false);
      landed(false);
    } else if (reducedMotion()) {
      flight.place(target, false);
      landed(true);
    } else {
      flight.fly(target, { x: surface.width / 2, y: surface.height / 2 }, landed);
    }
  };

  const relayout = () => {
    surface = { width: parent.clientWidth, height: parent.clientHeight };
    const target = pointer && options.project(pointer);
    if (!target) return;
    flight.place(target, true);
    paintShown(true);
  };

  const hide = () => {
    clearTimeout(untimedHide);
    shown = false;
    ringOnLanding = false;
    paintShown(false);
    flight.stop();
  };

  const onVisibilityChange = () => {
    const target = pointer && document.hidden && flight.flying ? options.project(pointer) : null;
    if (target) flight.place(target, false);
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  const resizes = new ResizeObserver(() => {
    if (parent.clientWidth !== surface.width || parent.clientHeight !== surface.height) relayout();
  });
  resizes.observe(parent);

  return {
    apply: (next) => {
      if (next.phase === "hide") {
        hide();
        return;
      }
      const moved = !pointer || pointer.x !== next.x || pointer.y !== next.y;
      pointer = next;
      setLabel(next.action === undefined ? null : options.label(next.action));
      shown = true;
      clearTimeout(untimedHide);
      if (next.action === undefined) untimedHide = setTimeout(hide, UNTIMED_HIDE_MS);
      if (next.phase === "move") {
        ringOnLanding = false;
        goTo(next, (drawn) => {
          if (ringOnLanding && drawn) showRing();
          ringOnLanding = false;
          if (next.action !== undefined) options.onArrived(next.sequence, drawn);
        });
        return;
      }
      if (moved) goTo(next, (drawn) => drawn && showRing());
      else if (flight.flying) ringOnLanding = true;
      else showRing();
    },
    relayout,
    hide,
    dispose: () => {
      clearTimeout(untimedHide);
      flight.stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      resizes.disconnect();
      mark.root.remove();
    },
  };
}
