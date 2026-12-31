import { BOT_COLORS, BOT_OTTERS, type BotCharacter, type BotSettings } from "@t3tools/contracts";

export type Mascot = (typeof BOT_OTTERS)[number];

// Keep the stored bot IDs so existing bots and their history retain the same identity.
type Layer = {
  d: string;
  fill?: string;
  stroke?: string;
  opacity?: number;
  fillRule?: "evenodd";
};

export type Appearance = Pick<BotSettings, "avatar" | "character">;

const originalColors = {
  Sunny: BOT_COLORS[0],
  Bolt: BOT_COLORS[1],
  Scout: BOT_COLORS[2],
  Clover: BOT_COLORS[3],
  Pip: BOT_COLORS[4],
  Echo: BOT_COLORS[5],
} satisfies Record<Mascot, BotCharacter["color"]>;

export function botCharacter(appearance: Appearance): BotCharacter | undefined {
  if (appearance.character) return appearance.character;
  const face = BOT_OTTERS.find((key) => key === appearance.avatar);
  return face ? { face, color: originalColors[face] } : undefined;
}

export function characterAvatar(character: BotCharacter): Appearance {
  const avatar = BOT_OTTERS.find((key) => key === character.face) ?? "Sunny";
  return { avatar, character };
}

const faces: Record<BotCharacter["face"], { path: string; detail?: Layer }> = {
  Sunny: {
    detail: { d: "M6 11h4v1h1v1H5v-1h1ZM7 11h2v1H7Z", opacity: 0.56, fillRule: "evenodd" },
    path: "M2 2h3v1h1v1h4V3h1V2h3v1h1v4h-1v1h1v5h-2v1h-2v1H5v-1H3v-1H1V8h1V7H1V3h1Z",
  },
  Scout: { path: "M2 1h1v1h2v1h1v1h4V3h1V2h2V1h1v13h-2v1H4v-1H2Z" },
  Pip: {
    detail: { d: "M2 9V7h1V6h1V5h8v1h1v1h1v2", fill: "none", stroke: "#fff", opacity: 0.5 },
    path: "M4 3h8v1h2v2h1v2h1v4h-2v1h-2v1H9v1H6v-1H4v-1H2v-1H0V8h1V6h1V4h2Z",
  },
  Clover: {
    path: "M7 5V2h2V1h4v2h-3v1H9v1h3v1h2v2h1v5h-2v1h-2v1H5v-1H3v-1H1V8h1V6h2V5Z",
  },
  Bolt: {
    detail: { d: "M8 1h3L9 4h2L7 7l1-3H6Z", opacity: 0.58 },
    path: "M5 3h6v1h2v1h1v2h2v4h-2v2h-2v1h-1v1H5v-1H4v-1H2v-2H0V7h2V5h1V4h2Z",
  },
  Echo: { path: "M7 5V2H6V0h4v2H9v3h3v1h2v2h1v6h-2v1H3v-1H1V8h1V6h2V5Z" },
  Comet: { path: "M1 2h3v1h2v2h4V3h2V2h3v4h-1v2h1v5h-2v1H3v-1H1V8h1V6H1Z" },
  Bean: { path: "M4 2h7v1h2v2h1v2h1v5h-1v1h-2v1H4v-1H2v-2H1V6h1V4h2Z" },
  Dot: { path: "M3 1h3v4h4V1h3v5h1v2h1v5h-2v1h-2v1H5v-1H3v-1H1V8h1V6h1Z" },
  Nova: { path: "M7 1h2v2h2v2h5v3h-2v2h-2v2h1v3h-3v-1H6v1H3v-3h1v-2H2V8H0V5h5V3h2Z" },
  Bloom: { path: "M5 1h6v2h2v2h2v5h-2v2h-2v2H5v-2H3v-2H1V5h2V3h2Z" },
  Chip: { path: "M7 1h2v3h4v2h2v6h-2v2H3v-2H1V6h2V4h4Z" },
};

export function mascotLayers(appearance: Mascot | BotCharacter): readonly Layer[] {
  const { face: avatar, color } =
    typeof appearance === "string"
      ? { face: appearance, color: originalColors[appearance] }
      : appearance;
  const { path, detail } = faces[avatar];
  const eyes =
    avatar === "Clover" || avatar === "Echo"
      ? "M4 8h2v4H4zm6 0h2v4h-2z"
      : BOT_OTTERS.some((face) => face === avatar)
        ? "M4 7h2v4H4zm6 0h2v4h-2z"
        : "M5 7h2v4H5zm5 0h2v4h-2z";
  return [{ d: path, fill: color }, { d: eyes }, ...(detail ? [detail] : [])];
}
