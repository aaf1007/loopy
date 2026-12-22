import type {
  EnvironmentId,
  ReviewDiffPreviewInput,
  ReviewDiffPreviewResult,
  ReviewDiffPreviewSource,
  ReviewDiffPreviewSourceKind,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, type AtomRegistry } from "effect/reactivity";

interface AnsweredGitSection {
  readonly comparison: string;
  readonly source: ReviewDiffPreviewSource | undefined;
}
export type AnsweredGitSections = Partial<Record<ReviewDiffPreviewSourceKind, AnsweredGitSection>>;

const NO_ANSWERED_GIT_SECTIONS: AnsweredGitSections = Object.freeze({});

// The last answered preview of each kind per worktree, so review keeps showing git sections while
// the live query is not mounted. useReviewSections still hides them unless the session grants file
// reads. Only the last comparison of a kind is kept, as a patch can be large.
const lastGitSectionsFamily = Atom.family((key: string) =>
  Atom.make(NO_ANSWERED_GIT_SECTIONS).pipe(
    Atom.keepAlive,
    Atom.withLabel(`mobile:review:git-sections:${key}`),
  ),
);

export function lastReviewGitSectionsAtom(environmentId: EnvironmentId, cwd: string) {
  return lastGitSectionsFamily(JSON.stringify([environmentId, cwd]));
}

function comparisonKey(input: ReviewDiffPreviewInput): string {
  return JSON.stringify([
    input.commitSha ?? null,
    input.baseRef ?? null,
    input.ignoreWhitespace === true,
  ]);
}

/** The answered source of `input`'s comparison, or none if another one was answered since. */
export function answeredReviewGitSource(
  answered: AnsweredGitSections,
  kind: ReviewDiffPreviewSourceKind,
  input: ReviewDiffPreviewInput,
): ReviewDiffPreviewSource | undefined {
  const section = answered[kind];
  return section?.comparison === comparisonKey(input) ? section.source : undefined;
}

export const recordReviewGitAnswer = (
  target: { readonly environmentId: EnvironmentId; readonly input: ReviewDiffPreviewInput },
  value: ReviewDiffPreviewResult,
  registry: AtomRegistry.AtomRegistry,
) =>
  Effect.sync(() => {
    const { input } = target;
    const kind = input.commitSha === undefined ? input.sourceKind : "commit";
    if (kind === undefined) return;
    const atom = lastReviewGitSectionsAtom(target.environmentId, input.cwd);
    registry.set(atom, {
      ...registry.get(atom),
      [kind]: {
        comparison: comparisonKey(input),
        source: value.sources.find((source) => source.kind === kind),
      },
    });
  });
