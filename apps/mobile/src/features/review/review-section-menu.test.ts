import { describe, expect, it } from "vite-plus/test";

import { m } from "../../i18n/messages";
import { buildReviewCommitMenuItems } from "./review-section-menu";

const NOW = Date.parse("2026-01-02T00:00:00Z");
const commit = (sha: string, subject: string) => ({
  sha,
  subject,
  committedAt: "2026-01-01T22:00:00Z",
});
const build = (
  commits: Parameters<typeof buildReviewCommitMenuItems>[0]["commits"],
  error: string | null = null,
) =>
  buildReviewCommitMenuItems({
    commits,
    error,
    selectedSectionId: "commit:bbbbbbbbbb",
    onSelectSection: () => undefined,
    resolve: m,
    nowMs: NOW,
  });

describe("buildReviewCommitMenuItems", () => {
  it("lists commits with the picked one checked", () => {
    expect(
      build({
        commits: [commit("aaaaaaaaaa", "Add a parser"), commit("bbbbbbbbbb", "")],
        truncated: false,
      }),
    ).toMatchObject([
      { title: "Add a parser", subtitle: "aaaaaaa · 2h", selected: false },
      { title: "bbbbbbb", selected: true },
    ]);
  });

  it("says when the list is loading, empty, cut short or unavailable", () => {
    const status = (items: ReturnType<typeof build>) => items.at(-1);
    expect(status(build(null))).toMatchObject({ title: "Loading commits...", disabled: true });
    expect(status(build({ commits: [], truncated: false }))).toMatchObject({
      title: "No commits on this branch.",
      disabled: true,
    });
    expect(
      status(build({ commits: [commit("aaaaaaaaaa", "One")], truncated: true })),
    ).toMatchObject({ title: "Showing latest 1 commits", disabled: true });
    expect(status(build(null, "Git failed"))).toMatchObject({ title: "Git failed" });
  });
});
