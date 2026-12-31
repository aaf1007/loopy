import { BOT_FACES, BOT_COLORS, BOT_OTTERS, BotAvatar } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { botCharacter, characterAvatar, mascotLayers } from "./botMascots.ts";

const originalAvatar = Schema.is(BotAvatar);

it.each(BOT_FACES)("renders %s in every color with an avatar for older clients", (face) => {
  for (const color of BOT_COLORS) {
    const character = { face, color };
    const saved = characterAvatar(character);
    expect(originalAvatar(saved.avatar)).toBe(true);
    expect(botCharacter(saved)).toEqual(character);
    expect(mascotLayers(character)[0]?.fill).toBe(color);
  }
});

it.each(BOT_OTTERS)("preserves the original %s mascot", (avatar) => {
  const character = botCharacter({ avatar });
  expect(character?.face).toBe(avatar);
  expect(character?.color).toBe(BOT_COLORS[BOT_FACES.indexOf(avatar)]);
  expect(mascotLayers(character!)).toEqual(mascotLayers(avatar));
});

it("leaves uploaded images alone", () => {
  expect(botCharacter({ avatar: "data:image/png;base64,ZXhhbXBsZQ==" })).toBeUndefined();
});
