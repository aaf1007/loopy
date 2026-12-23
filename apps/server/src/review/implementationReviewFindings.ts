import {
  IMPLEMENTATION_REVIEW_MAX_FINDINGS,
  type ImplementationReview,
  type ImplementationReviewFinding,
} from "@t3tools/contracts";
import type { ImplementationReviewGenerationResult } from "@t3tools/provider-core/server/textGeneration";
import { truncate } from "@t3tools/shared/String";

import type { ReviewChange } from "./ImplementationReviewChange.ts";

const PRIORITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as const;
const MAX_TITLE_LENGTH = 200;
const MAX_DETAIL_LENGTH = 1_000;

/**
 * The result a reply stands for, or null when it cannot be trusted. A reply that contradicts itself
 * or points outside the change fails whole: dropping what does not fit could leave "clean".
 */
export function readFindings(
  reply: ImplementationReviewGenerationResult,
  lines: ReviewChange["lines"],
): Pick<ImplementationReview, "status" | "findings" | "omittedFindings"> | null {
  if ((reply.verdict === "clean") !== (reply.findings.length === 0)) return null;
  if (reply.verdict === "clean") return { status: "clean" };
  const findings: Array<ImplementationReviewFinding> = [];
  for (const finding of reply.findings) {
    const given = finding.path.trim();
    const path = [given, given.replace(/^(?:[ab]|\.)\//, "")].find((name) => lines.has(name));
    const title = truncate(finding.title, MAX_TITLE_LENGTH);
    if (path === undefined || title === "") return null;
    const { line } = finding;
    const shown =
      line !== null && lines.get(path)!.some(([start, end]) => line >= start && line <= end);
    findings.push({
      priority: finding.priority,
      path,
      line: shown ? line : null,
      title,
      detail: truncate(finding.detail, MAX_DETAIL_LENGTH),
    });
  }
  const ordered = findings.toSorted(
    (left, right) => PRIORITY_ORDER[left.priority] - PRIORITY_ORDER[right.priority],
  );
  const omitted = ordered.length - IMPLEMENTATION_REVIEW_MAX_FINDINGS;
  return {
    status: "findings",
    findings: ordered.slice(0, IMPLEMENTATION_REVIEW_MAX_FINDINGS),
    ...(omitted > 0 ? { omittedFindings: omitted } : {}),
  };
}
