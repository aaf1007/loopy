import { createReviewEnvironmentAtoms } from "@t3tools/client-runtime/state/review";

import { connectionAtomRuntime } from "../connection/runtime";
import { savedFileCountAtom } from "./projects";
import { recordReviewGitAnswer } from "./reviewGitSections";

export const reviewEnvironment = createReviewEnvironmentAtoms(connectionAtomRuntime, {
  diffPreviewRefreshTrigger: savedFileCountAtom,
  onDiffPreviewAnswer: recordReviewGitAnswer,
});
