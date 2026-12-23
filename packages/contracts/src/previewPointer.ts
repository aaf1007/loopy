import * as Schema from "effect/Schema";

/** What the agent is doing where its cursor points. Clients show an unknown one without a label. */
export const PreviewPointerAction = Schema.Literals([
  "click",
  "type",
  "scroll",
  "hover",
  "drag",
  "select",
  "upload",
  "press",
  "navigate",
]);
export type PreviewPointerAction = typeof PreviewPointerAction.Type;

/**
 * A client's answer to a "move" pointer message that carries an action. The agent's click
 * waits for the first `drawn` answer; `drawn: false` says not to wait for this client.
 */
export const PreviewPointerArrival = Schema.Struct({
  type: Schema.Literal("pointerArrived"),
  sequence: Schema.Int,
  drawn: Schema.Boolean,
});
export type PreviewPointerArrival = typeof PreviewPointerArrival.Type;
