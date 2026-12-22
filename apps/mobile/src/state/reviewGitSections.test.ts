import { describe, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type ReviewDiffPreviewInput,
  type ReviewDiffPreviewSourceKind,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";

import {
  answeredReviewGitSource,
  lastReviewGitSectionsAtom,
  recordReviewGitAnswer,
} from "./reviewGitSections";

const environmentId = EnvironmentId.make("env-1");
const cwd = "/work";

const answer = (
  registry: AtomRegistry.AtomRegistry,
  kind: ReviewDiffPreviewSourceKind,
  input: ReviewDiffPreviewInput,
  diff: string,
) =>
  recordReviewGitAnswer(
    { environmentId, input },
    {
      cwd,
      generatedAt: DateTime.makeUnsafe(0),
      sources: [
        {
          id: kind,
          kind,
          title: kind,
          baseRef: null,
          headRef: null,
          diff,
          diffHash: diff,
          truncated: false,
        },
      ],
    },
    registry,
  );

describe("recordReviewGitAnswer", () => {
  it.effect("shows a saved diff only for the comparison it answers", () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      const saved = (kind: ReviewDiffPreviewSourceKind, input: ReviewDiffPreviewInput) =>
        answeredReviewGitSource(
          registry.get(lastReviewGitSectionsAtom(environmentId, cwd)),
          kind,
          input,
        )?.diff;
      const changes = { cwd, sourceKind: "branch-range" } as const;
      const againstRelease = { ...changes, baseRef: "release" };
      const uncommitted = { cwd, sourceKind: "working-tree" } as const;

      yield* answer(registry, "working-tree", uncommitted, "uncommitted");
      yield* answer(registry, "branch-range", changes, "against main");
      expect(saved("branch-range", changes)).toBe("against main");
      expect(saved("branch-range", againstRelease)).toBeUndefined();
      expect(saved("branch-range", { ...changes, ignoreWhitespace: true })).toBeUndefined();

      yield* answer(registry, "branch-range", againstRelease, "against release");
      expect(saved("branch-range", againstRelease)).toBe("against release");
      expect(saved("branch-range", changes)).toBeUndefined();
      expect(saved("working-tree", uncommitted)).toBe("uncommitted");

      yield* answer(registry, "commit", { cwd, commitSha: "abc" }, "one commit");
      expect(saved("commit", { cwd, commitSha: "abc" })).toBe("one commit");
      expect(saved("commit", { cwd, commitSha: "def" })).toBeUndefined();
      registry.dispose();
    }),
  );
});
