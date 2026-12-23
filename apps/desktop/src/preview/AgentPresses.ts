export type PressKind = "pointer" | "key";

/** The guest's report crosses processes, so it can trail the reply to the press. */
const REPORT_LAG_MS = 150;

export const pressKind = (method: string, params: Record<string, unknown>): PressKind | null => {
  const type = params["type"];
  if (method === "Input.dispatchMouseEvent") return type === "mousePressed" ? "pointer" : null;
  if (method === "Input.dispatchTouchEvent") return type === "touchStart" ? "pointer" : null;
  if (method !== "Input.dispatchKeyEvent") return null;
  return type === "keyDown" || type === "rawKeyDown" ? "key" : null;
};

/** The guest reports every trusted press alike; this tells the agent's own from a person's. */
export function createAgentPresses(now: () => number) {
  const pending = { pointer: new Set<object>(), key: new Set<object>() };
  const settledAt = { pointer: Number.NEGATIVE_INFINITY, key: Number.NEGATIVE_INFINITY };
  return {
    during: <A>(kind: PressKind, sent: Promise<A>): Promise<A> => {
      const press = {};
      pending[kind].add(press);
      return sent.finally(() => {
        if (pending[kind].delete(press)) settledAt[kind] = now();
      });
    },
    made: (kind: PressKind) => pending[kind].size > 0 || now() - settledAt[kind] <= REPORT_LAG_MS,
    /** For presses that will never be answered, which would otherwise claim every later one. */
    abandon: () => {
      for (const kind of ["pointer", "key"] as const) {
        if (pending[kind].size === 0) continue;
        pending[kind].clear();
        settledAt[kind] = now();
      }
    },
  };
}
