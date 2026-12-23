export interface AgentCursorPoint {
  readonly x: number;
  readonly y: number;
}

export interface AgentCursorSize {
  readonly width: number;
  readonly height: number;
}

export interface AgentCursorPose extends AgentCursorPoint {
  /** Degrees the arrow leans into its flight. */
  readonly turn: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

/** In a 22 by 24 box with the tip at 2, 2. */
export const AGENT_CURSOR_PATH =
  "M2 2l17.8 8.7c1 .5.63 1.55-.17 1.64l-7.26.86-3.87 7.4c-.51.89-1.52.78-1.73-.24z";

/** The longest flight `agentCursorPose` draws. */
export const AGENT_CURSOR_MAX_FLIGHT_MS = 502;

/**
 * Where the cursor is `elapsedMs` into its flight, or null once it has landed.
 * Self-contained: recordings run its source inside their own page.
 */
export function agentCursorPose(
  from: AgentCursorPoint,
  to: AgentCursorPoint,
  elapsedMs: number,
): AgentCursorPose | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  const short = distance < 142;
  const time = elapsedMs / (short ? 225 : Math.min(502, 263 + distance * 0.42));
  if (distance < 1 || time >= 1) return null;
  // A critically damped spring, scaled so that it reaches 1 when the time is up.
  const spring = time * 7.6;
  const progress = (1 - (1 + spring) * Math.exp(-spring)) / 0.995696;
  const speed = spring * Math.exp(1 - spring);
  const bend = short ? Math.min(9, distance * 0.12) : Math.min(distance * 0.115, 46);
  return {
    x: from.x + dx * progress,
    y: from.y + dy * progress - bend * Math.sin(Math.min(progress, 1) * Math.PI),
    turn: Math.sign(dx) * speed * (short ? 6 : 14),
    scaleX: 1 + speed * 0.08,
    scaleY: 1 + speed * 0.14,
  };
}

/** Keeps the arrow inside the surface and its label clear of the right and bottom edges. */
export function agentCursorPlacement(
  point: AgentCursorPoint,
  surface: AgentCursorSize,
  labelWidth: number,
): AgentCursorPoint & { readonly labelLeft: boolean; readonly labelAbove: boolean } {
  const x = Math.max(11, Math.min(surface.width - 13, point.x));
  const y = Math.max(9, Math.min(surface.height - 14, point.y));
  const right = surface.width - x;
  return {
    x,
    y,
    labelLeft: right < Math.max(95, labelWidth + 23) && x > right,
    labelAbove: surface.height - y < 51,
  };
}

/** `drawn` is false when the cursor was put in place without anyone seeing it fly there. */
export type AgentCursorLanded = (drawn: boolean) => void;

/** Runs one flight at a time and asks for frames only while one is under way. */
export function createAgentCursorFlight(host: {
  readonly now: () => number;
  readonly requestFrame: (run: () => void) => number;
  readonly cancelFrame: (id: number) => void;
  readonly draw: (pose: AgentCursorPose) => void;
}) {
  let position: AgentCursorPoint | null = null;
  let flight: { readonly frame: number; readonly landed: AgentCursorLanded } | null = null;

  const rest = (point: AgentCursorPoint) => {
    position = point;
    host.draw({ ...point, turn: 0, scaleX: 1, scaleY: 1 });
  };
  const end = (drawn: boolean) => {
    const ended = flight;
    flight = null;
    if (!ended) return;
    host.cancelFrame(ended.frame);
    ended.landed(drawn);
  };

  return {
    get flying() {
      return flight !== null;
    },
    /** Flies from the current position, or from `origin` when there is none. */
    fly: (to: AgentCursorPoint, origin: AgentCursorPoint, landed: AgentCursorLanded) => {
      end(false);
      const from = position ?? origin;
      const startedAt = host.now();
      const step = () => {
        const pose = agentCursorPose(from, to, host.now() - startedAt);
        if (!pose) {
          rest(to);
          end(true);
          return;
        }
        position = pose;
        host.draw(pose);
        flight = { frame: host.requestFrame(step), landed };
      };
      flight = { frame: host.requestFrame(step), landed };
    },
    /** Jumps there, ending any flight. */
    place: (point: AgentCursorPoint, drawn: boolean) => {
      rest(point);
      end(drawn);
    },
    /** Stays where it is, so that the next flight starts from here. */
    stop: () => end(false),
  };
}
