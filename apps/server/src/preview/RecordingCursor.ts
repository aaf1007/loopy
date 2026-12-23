import {
  AGENT_CURSOR_PATH,
  agentCursorPlacement,
  agentCursorPose,
} from "@t3tools/shared/agentCursor";

/**
 * Source of `createAgentCursor(repaint)` for the page that encodes recordings, where only
 * canvas drawing reaches the video. Labels stay English: a recording belongs to no viewer.
 */
export const recordingCursorScript = `const createAgentCursor = (repaint) => {
  const poseAt = ${agentCursorPose.toString()};
  const placeIn = ${agentCursorPlacement.toString()};
  const ARROW = new Path2D(${JSON.stringify(AGENT_CURSOR_PATH)});
  const RING_MS = 360;
  let pose = null;
  let middle = null;
  let flight = null;
  let ringAt = null;
  let label = "";
  let timer = null;
  const rest = (point) => { pose = { x: point.x, y: point.y, turn: 0, scaleX: 1, scaleY: 1 }; };
  const land = () => {
    const landed = flight;
    flight = null;
    if (!landed) return;
    rest(landed.to);
    if (landed.click) ringAt = performance.now();
    landed.resolve();
  };
  const tick = () => {
    if (flight) {
      const next = poseAt(flight.from, flight.to, performance.now() - flight.at);
      if (next) pose = next;
      else land();
    }
    if (ringAt !== null && performance.now() - ringAt >= RING_MS) ringAt = null;
    if (!flight && ringAt === null) { clearInterval(timer); timer = null; }
    repaint();
  };
  const animate = () => { timer ??= setInterval(tick, 33); };
  return {
    show(message) {
      if (message.phase === "click") {
        if (flight) flight.click = true;
        else ringAt = performance.now();
        animate();
        return;
      }
      const from = pose ?? middle;
      land();
      if (message.phase === "hide") {
        pose = null;
        repaint();
        return;
      }
      label = message.action[0].toUpperCase() + message.action.slice(1);
      if (!from) {
        rest(message);
        repaint();
        return;
      }
      return new Promise((resolve) => {
        flight = { from, to: message, at: performance.now(), click: false, resolve };
        animate();
      });
    },
    /** Draws over the page, which starts at x, y on the canvas and has this scale and CSS size. */
    draw(context, page) {
      middle = { x: page.width / 2, y: page.height / 2 };
      if (!pose) return;
      context.font = "600 11px system-ui, sans-serif";
      const labelWidth = context.measureText(label).width + 16;
      const placed = placeIn(pose, page, labelWidth);
      context.save();
      context.translate(page.x, page.y);
      context.scale(page.scale, page.scale);
      context.translate(placed.x, placed.y);
      if (ringAt !== null) {
        const age = Math.min((performance.now() - ringAt) / RING_MS, 1);
        context.globalAlpha = 0.6 * (1 - age);
        context.beginPath();
        context.arc(0, 0, 14.5 * (0.35 + 1.07 * age), 0, Math.PI * 2);
        context.fillStyle = "rgba(37,99,235,.13)";
        context.fill();
        context.strokeStyle = "#2563eb";
        context.lineWidth = 1.5;
        context.stroke();
        context.globalAlpha = 1;
      }
      const left = placed.labelLeft ? -8 - labelWidth : 15;
      const top = placed.labelAbove ? -25 : 17;
      context.beginPath();
      context.roundRect(left, top, labelWidth, 21, 5);
      context.fillStyle = "#18181b";
      context.fill();
      context.fillStyle = "#fff";
      context.textBaseline = "middle";
      context.fillText(label, left + 8, top + 11);
      context.rotate(pose.turn * Math.PI / 180);
      context.scale(pose.scaleX, pose.scaleY);
      context.translate(-2, -2);
      context.lineWidth = 1.65;
      context.lineJoin = "round";
      context.strokeStyle = "#fff";
      context.fillStyle = "#2563eb";
      context.shadowColor = "rgba(0,0,0,.36)";
      context.shadowBlur = 3;
      context.stroke(ARROW);
      context.shadowColor = "transparent";
      context.fill(ARROW);
      context.stroke(ARROW);
      context.restore();
    },
  };
};`;
