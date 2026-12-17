import * as Schema from "effect/Schema";

const ThemeDitherPattern = Schema.Literals(["bayer", "dots", "noise", "lines"]);
const ThemeDitherSurface = Schema.Literals(["canvas", "sidebar", "panels"]);

/**
 * Retired: clients no longer paint dither. Theme files and settings saved before it was
 * retired still carry it, so it stays readable and round-trips unchanged.
 */
export const ThemeDither = Schema.Struct({
  pattern: ThemeDitherPattern,
  strength: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  scale: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
  color: Schema.optional(Schema.String.check(Schema.isPattern(/^#(?:[0-9a-fA-F]{6})$/))),
  surfaces: Schema.optional(Schema.Array(ThemeDitherSurface)),
  motion: Schema.optional(Schema.Boolean),
  speed: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 25, maximum: 300 }))),
});
export type ThemeDither = typeof ThemeDither.Type;

export const ThemeDitherOverride = Schema.Union([Schema.Literal("theme"), ThemeDither]);
export type ThemeDitherOverride = typeof ThemeDitherOverride.Type;
