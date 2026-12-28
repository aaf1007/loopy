import type { BOT_OTTERS } from "@t3tools/contracts";

export type Mascot = (typeof BOT_OTTERS)[number];

// Keep the stored bot IDs so existing bots and their history retain the same identity.
type Layer = {
  d: string;
  fill?: string;
  stroke?: string;
  opacity?: number;
  fillRule?: "evenodd";
};

const faces: Record<Mascot, { color: string; path: string; detail?: Layer }> = {
  Sunny: {
    detail: { d: "M6 11h4v1h1v1H5v-1h1ZM7 11h2v1H7Z", opacity: 0.56, fillRule: "evenodd" },
    color: "#9ca9bb",
    path: "M2 2h3v1h1v1h4V3h1V2h3v1h1v4h-1v1h1v5h-2v1h-2v1H5v-1H3v-1H1V8h1V7H1V3h1Z",
  },
  Scout: { color: "#8444ee", path: "M2 1h1v1h2v1h1v1h4V3h1V2h2V1h1v13h-2v1H4v-1H2Z" },
  Pip: {
    detail: { d: "M2 9V7h1V6h1V5h8v1h1v1h1v2", fill: "none", stroke: "#fff", opacity: 0.5 },
    color: "#2f70fc",
    path: "M4 3h8v1h2v2h1v2h1v4h-2v1h-2v1H9v1H6v-1H4v-1H2v-1H0V8h1V6h1V4h2Z",
  },
  Clover: {
    color: "#10ab70",
    path: "M7 5V2h2V1h4v2h-3v1H9v1h3v1h2v2h1v5h-2v1h-2v1H5v-1H3v-1H1V8h1V6h2V5Z",
  },
  Bolt: {
    detail: { d: "M8 1h3L9 4h2L7 7l1-3H6Z", opacity: 0.58 },
    color: "#f58211",
    path: "M5 3h6v1h2v1h1v2h2v4h-2v2h-2v1h-1v1H5v-1H4v-1H2v-2H0V7h2V5h1V4h2Z",
  },
  Echo: { color: "#0aa6e6", path: "M7 5V2H6V0h4v2H9v3h3v1h2v2h1v6h-2v1H3v-1H1V8h1V6h2V5Z" },
};

export function mascotLayers(avatar: Mascot): readonly Layer[] {
  const { color, path, detail } = faces[avatar];
  const eyes =
    avatar === "Clover" || avatar === "Echo"
      ? "M4 8h2v4H4zm6 0h2v4h-2z"
      : "M4 7h2v4H4zm6 0h2v4h-2z";
  return [{ d: path, fill: color }, { d: eyes }, ...(detail ? [detail] : [])];
}
