import { useState } from "react";
import type { EnvironmentId } from "@t3tools/contracts";

import { reviewEnvironment } from "../../state/review";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  NO_FILE_CONTEXT,
  NO_FILE_CONTEXTS,
  revealReviewContext,
  reviewContextSource,
  reviewFileMatchesContents,
  splitReviewFileLines,
  type ReviewContextGap,
  type ReviewFileContext,
  type ReviewFileContexts,
} from "./reviewFileContext";
import type { ReviewSectionItem } from "./reviewModel";

/** The unmodified lines the reader opened around a section's changes. A file is read on first use. */
export function useReviewFileContexts(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly section: ReviewSectionItem | null;
  readonly onRefresh: () => Promise<void>;
}) {
  const { environmentId, cwd, onRefresh } = input;
  const source = cwd === null ? null : reviewContextSource(input.section);
  const [contexts, setContexts] = useState<ReviewFileContexts>(NO_FILE_CONTEXTS);
  const readContents = useAtomCommand(reviewEnvironment.diffFileContents, {
    reportFailure: false,
    reportDefect: false,
  });

  const reveal = async ({ file, key: gapKey }: ReviewContextGap) => {
    if (cwd === null || source === null) return;
    const update = (change: (context: ReviewFileContext) => ReviewFileContext) =>
      setContexts((current) =>
        new Map(current).set(file.cacheKey, change(current.get(file.cacheKey) ?? NO_FILE_CONTEXT)),
      );
    const { lines, request } = contexts.get(file.cacheKey) ?? NO_FILE_CONTEXT;
    if (request?.status === "loading") return;
    if (request?.status === "changed" && request.gapKey === gapKey) {
      update(() => NO_FILE_CONTEXT);
      await onRefresh();
      return;
    }
    if (lines !== null) {
      update((context) => revealReviewContext(file, context, gapKey));
      return;
    }

    update((context) => ({ ...context, request: { gapKey, status: "loading" } }));
    const result = await readContents({
      environmentId,
      input: {
        cwd,
        sourceKind: source.kind,
        changeType: file.changeType,
        baseRef: source.baseRef,
        headRef: source.headRef,
        oldPath: file.previousPath ?? file.path,
        newPath: file.path,
      },
    });
    const status =
      result._tag !== "Success"
        ? "unreadable"
        : reviewFileMatchesContents(file, result.value)
          ? null
          : "changed";
    update((context) => {
      // A second tap before this file's row redraws shares the read; only one may open lines.
      if (context.request?.status !== "loading") return context;
      if (result._tag !== "Success" || status !== null) {
        return { ...context, request: { gapKey, status: status ?? "unreadable" } };
      }
      return revealReviewContext(
        file,
        { ...context, lines: splitReviewFileLines(result.value.newContents), request: null },
        gapKey,
      );
    });
  };

  return { contexts: source === null ? null : contexts, reveal };
}
