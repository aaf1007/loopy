import type { ReviewBranchCommitsResult } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { MessageResolver } from "../../i18n/messages";
import { relativeTime } from "../../lib/time";
import { getReviewSectionIdForCommit, type ReviewSectionItem } from "./reviewModel";

export interface ReviewSectionMenu {
  readonly workingTree: ReviewSectionItem | null;
  readonly branchChanges: ReviewSectionItem | null;
  readonly latestTurn: ReviewSectionItem | null;
  readonly turns: ReadonlyArray<ReviewSectionItem>;
}

export function buildReviewSectionMenu(
  sections: ReadonlyArray<ReviewSectionItem>,
): ReviewSectionMenu {
  const turns = sections.filter((section) => section.kind === "turn");

  return {
    workingTree: sections.find((section) => section.kind === "working-tree") ?? null,
    branchChanges: sections.find((section) => section.kind === "branch-range") ?? null,
    latestTurn: turns[0] ?? null,
    turns,
  };
}

/** The branch's commits as menu rows, with a disabled row for anything the list cannot show. */
export function buildReviewCommitMenuItems(input: {
  readonly commits: ReviewBranchCommitsResult | null;
  readonly error: string | null;
  readonly selectedSectionId: string | null;
  readonly onSelectSection: (sectionId: string) => void;
  readonly resolve: MessageResolver;
  readonly nowMs?: number;
}): ReadonlyArray<AppBarMenuItem> {
  const { commits, resolve } = input;
  const rows = (commits?.commits ?? []).map((commit): AppBarMenuItem => {
    const sectionId = getReviewSectionIdForCommit(commit.sha);
    return {
      id: `section:${sectionId}`,
      title: commit.subject || commit.sha.slice(0, 7),
      subtitle: `${commit.sha.slice(0, 7)} · ${relativeTime(commit.committedAt, input.nowMs, resolve)}`,
      selected: sectionId === input.selectedSectionId,
      onPress: () => input.onSelectSection(sectionId),
    };
  });
  const status =
    input.error ??
    (commits === null
      ? resolve(msg("Loading commits..."))
      : commits.commits.length === 0
        ? resolve(msg("No commits on this branch."))
        : commits.truncated
          ? resolve(
              msg(
                "{count, plural, one {Showing latest {count} commits} other {Showing latest {count} commits}}",
                { count: commits.commits.length },
              ),
            )
          : null);
  return status === null
    ? rows
    : [...rows, { id: "commits:status", title: status, disabled: true, onPress: () => undefined }];
}
