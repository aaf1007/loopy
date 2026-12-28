import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, PositiveInt } from "./baseSchemas.ts";

const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const RunId = Schema.String.check(Schema.isUUID());
const CheckCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }));

export const CheckoutSubtotal = Schema.Literals([4999, 5000, 5001]);
export type CheckoutSubtotal = typeof CheckoutSubtotal.Type;

export const CheckoutObservation = Schema.Struct({
  subtotalCents: CheckoutSubtotal,
  shippingCents: NonNegativeInt,
  totalCents: NonNegativeInt,
  expectedTotalCents: NonNegativeInt,
  passed: Schema.Boolean,
  captureId: Digest,
});
export type CheckoutObservation = typeof CheckoutObservation.Type;

/** A historical host observation. Only a fresh server comparison can mark it verified. */
export const CheckoutRun = Schema.Struct({
  id: RunId,
  baselineId: Schema.NullOr(RunId),
  jobId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:@-]{1,256}$/)),
  worktreeId: Digest,
  baseSha: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)),
  revision: Digest,
  checkId: Digest,
  route: Schema.Literal("https://checkout.invalid/guest"),
  state: Schema.Literal("guest"),
  viewport: Schema.Struct({ width: PositiveInt, height: PositiveInt }),
  browserVersion: Schema.String.check(Schema.isPattern(/^[0-9.]{1,48}$/)),
  startedAt: IsoDateTime,
  finishedAt: IsoDateTime,
  observations: Schema.Array(CheckoutObservation).check(
    Schema.isMinLength(3),
    Schema.isMaxLength(3),
  ),
  passed: CheckCount,
  failed: CheckCount,
  exitCode: Schema.Literals([0, 1]),
  diff: Schema.String.check(Schema.isMaxLength(512)),
});
export type CheckoutRun = typeof CheckoutRun.Type;

export const CheckoutEvidence = Schema.Struct({ baseline: CheckoutRun, after: CheckoutRun });
export type CheckoutEvidence = typeof CheckoutEvidence.Type;

export const CheckoutValidity = Schema.Literals(["verified", "failed", "stale", "unavailable"]);
export type CheckoutValidity = typeof CheckoutValidity.Type;
