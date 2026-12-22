import { useGT } from "gt-react-native";
import { useState } from "react";
import type { NativeSyntheticEvent } from "react-native";
import { useNavigation } from "@react-navigation/native";
import * as Arr from "effect/Array";
import { pipe } from "effect/Function";
import * as Result from "effect/Result";

import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  buildReviewCommentTarget,
  clearReviewCommentTarget,
  completeReviewCommentRange,
  formatReviewSelectedRangeLabel,
  getSelectedReviewCommentLines,
  nextReviewSheetId,
  reviewCommentSelectionScope,
  setReviewCommentTarget,
  startReviewCommentRange,
  useReviewCommentSelection,
} from "./reviewCommentSelection";
import type { NativeReviewDiffData } from "./nativeReviewDiffAdapter";
import type { ReviewSectionItem } from "./reviewModel";

export function useReviewCommentSelectionController(input: {
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly selectedSection: ReviewSectionItem | null;
  readonly nativeReviewDiffData: NativeReviewDiffData;
  /** Where the file viewer finds a file of the diff; null when it cannot show it. */
  readonly viewerPath: (filePath: string) => string | null;
}) {
  const { environmentId, nativeReviewDiffData, selectedSection, threadId, viewerPath } = input;
  const gt = useGT();
  const navigation = useNavigation();
  const [sheetId] = useState(nextReviewSheetId);
  // Scoping the selection to this sheet, thread, section and diff drops it when the sheet
  // reopens, either changes, or a section comes back with different lines.
  const scope = reviewCommentSelectionScope(
    sheetId,
    environmentId && threadId ? scopedThreadKey(environmentId, threadId) : null,
    selectedSection === null
      ? null
      : {
          id: selectedSection.id,
          content: selectedSection.source?.diffHash ?? selectedSection.diff,
        },
  );
  const { target: activeCommentTarget, pending: pendingRange } = useReviewCommentSelection(scope);
  const hasRangeTarget =
    activeCommentTarget !== null && activeCommentTarget.startIndex !== activeCommentTarget.endIndex;

  const openReviewCommentSheet = (filePath: string) => {
    if (!environmentId || !threadId) {
      return;
    }

    navigation.navigate("ThreadReviewComment", {
      environmentId,
      threadId,
      viewerPath: viewerPath(filePath),
    });
  };

  const selectedRowIds = hasRangeTarget
    ? pipe(
        getSelectedReviewCommentLines(activeCommentTarget),
        Arr.filterMap((line) => {
          const rowId = nativeReviewDiffData.rowIdByCommentLineId.get(line.id);
          return rowId ? Result.succeed(rowId) : Result.failVoid;
        }),
      )
    : pendingRange
      ? [pendingRange.rowId]
      : [];

  const selectionAction = hasRangeTarget
    ? {
        title: gt("Comment on {range}", {
          range: formatReviewSelectedRangeLabel(activeCommentTarget),
        }),
        onOpenComment: () => openReviewCommentSheet(activeCommentTarget.filePath),
      }
    : pendingRange
      ? { title: gt("Select range end"), onOpenComment: null }
      : null;

  const onPressLine = (
    event: NativeSyntheticEvent<{
      readonly rowId?: string;
      readonly gesture?: "tap" | "longPress";
    }>,
  ) => {
    if (!selectedSection || scope === null) {
      return;
    }

    const { rowId, gesture } = event.nativeEvent;
    if (!rowId) {
      return;
    }

    const target = nativeReviewDiffData.commentTargetsByRowId.get(rowId);
    if (!target) {
      return;
    }

    if (gesture === "longPress") {
      startReviewCommentRange(scope, {
        sectionId: selectedSection.id,
        sectionTitle: selectedSection.title,
        filePath: target.filePath,
        lines: target.lines,
        lineIndex: target.lineIndex,
        rowId,
      });
      return;
    }

    // Lines revealed since the range started move its first line, but not that line's row id.
    const rangeStart =
      pendingRange && nativeReviewDiffData.commentTargetsByRowId.get(pendingRange.rowId);
    if (pendingRange && rangeStart && pendingRange.filePath === target.filePath) {
      completeReviewCommentRange(
        scope,
        buildReviewCommentTarget(
          { ...pendingRange, lines: target.lines },
          rangeStart.lineIndex,
          target.lineIndex,
        ),
      );
      return;
    }

    setReviewCommentTarget(scope, {
      sectionTitle: selectedSection.title,
      sectionId: selectedSection.id,
      filePath: target.filePath,
      lines: target.lines,
      startIndex: target.lineIndex,
      endIndex: target.lineIndex,
    });
    openReviewCommentSheet(target.filePath);
  };

  return {
    selectedRowIds,
    selectionAction,
    onPressLine,
    clearSelection: clearReviewCommentTarget,
  };
}
