// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fingerprints are also computed in Playwright's synchronous response checks.
import * as NodeCrypto from "node:crypto";
import { CheckoutRun } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export interface CheckoutTarget {
  readonly workspaceRoot: string;
  readonly worktreePath: string;
  readonly baseSha: string;
  readonly jobId: string;
}

export class CheckoutError extends Schema.TaggedError<CheckoutError>()("CheckoutError", {
  code: Schema.Literals([
    "unsafe_workspace",
    "base_changed",
    "fixture_changed",
    "not_reproduced",
    "browser_unavailable",
    "timeout",
    "inconsistent",
    "capture_unavailable",
    "invalid_evidence",
    "stale",
  ]),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message() {
    return `Guest checkout check could not be completed (${this.code}).`;
  }
  static wrap(code: CheckoutError["code"]) {
    return (cause: unknown) =>
      isCheckoutError(cause) ? cause : new CheckoutError({ code, cause });
  }
}

const isCheckoutError = Schema.is(CheckoutError);
export const isRun = Schema.is(CheckoutRun);
export const hash = (value: string | Uint8Array) =>
  NodeCrypto.createHash("sha256").update(value).digest("hex");

// Exact bytes of scripts/scenarios/fixtures/checkout/checkout.html, reviewed before allowing any script to run.
export const originalRevision = "91c29f25fadf590ccb8ffafb2511c87d3e0c07da9258a49bb523b3cf9487afe4";
export const original = "subtotalCents > 5000";
export const corrected = "subtotalCents >= 5000";
const conditions = [original, corrected, "subtotalCents >= 5100"] as const;

export function fixture(html: string) {
  const condition = conditions.find((value) => html.includes(value));
  if (!condition || hash(html.replace(condition, original)) !== originalRevision) return null;
  const lines = html.split("\n");
  const index = lines.findIndex((line) => line.includes(condition));
  const line = lines[index]!;
  const diff =
    condition === original
      ? ""
      : [
          "--- a/checkout.html",
          "+++ b/checkout.html",
          `@@ -${index + 1} +${index + 1} @@`,
          `-${line.replace(condition, original)}`,
          `+${line}`,
          "",
        ].join("\n");
  return { html, condition, revision: hash(html), diff };
}

export type Fixture = NonNullable<ReturnType<typeof fixture>>;
