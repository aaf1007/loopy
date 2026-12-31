import type {
  BranchNamingOptions,
  ChatAttachment,
  ImplementationReviewPriority,
  ModelSelection,
  ProjectId,
  PullRequestReviewGuide,
  StudioProposal,
  TextGenerationError,
} from "@t3tools/contracts";
import type * as Effect from "effect/Effect";

import type { TextGenerationPolicy } from "./textGenerationPolicy.ts";
import type { ThreadTitleForkSource } from "./textGenerationPrompts.ts";

export interface CommitMessageGenerationInput {
  cwd: string;
  branch: string | null;
  stagedSummary: string;
  stagedPatch: string;
  includeBranch?: boolean;
  policy?: TextGenerationPolicy | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface CommitMessageGenerationResult {
  subject: string;
  body: string;
  branch?: string | undefined;
}

export interface PrContentGenerationInput {
  cwd: string;
  baseBranch: string;
  headBranch: string;
  commitSummary: string;
  diffSummary: string;
  diffPatch: string;
  changeRequestTemplate?: string | undefined;
  threadContext?: string | undefined;
  policy?: TextGenerationPolicy | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface PrContentGenerationResult {
  title: string;
  body: string;
}

export interface BranchNameGenerationInput {
  naming?: BranchNamingOptions | undefined;
  cwd: string;
  message: string;
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface BranchNameGenerationResult {
  branch: string;
}

export interface ThreadTitleGenerationInput {
  linkedContext?: string | undefined;
  cwd: string;
  message: string;
  projectTitle?: string | undefined;
  previousTitle?: string | undefined;
  forkSource?: ThreadTitleForkSource | undefined;
  attachments?: ReadonlyArray<ChatAttachment> | undefined;
  instructions?: string | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export interface ThreadTitleGenerationResult {
  title: string;
  needsRefinement?: boolean | undefined;
}

export interface ReviewGuideStackLayer {
  readonly number: number;
  readonly title: string | null;
  readonly headSha: string | null;
  readonly state: "open" | "closed" | "merged";
}

export interface ReviewGuideGenerationInput {
  cwd: string;
  number: number;
  title: string;
  description: string;
  baseBranch: string;
  baseCommit: string;
  settledReview: string;
  instructions?: string | undefined;
  stack?: ReadonlyArray<ReviewGuideStackLayer> | undefined;
  modelSelection: ModelSelection;
  projectId?: ProjectId | null | undefined;
}

export type ReviewGuideGenerationResult = Omit<
  PullRequestReviewGuide,
  "headSha" | "generatedAt" | "modelSelection"
>;

export interface TranscriptionPostProcessingInput {
  cwd: string;
  prompt: string;
  modelSelection: ModelSelection;
}

export interface TranscriptionPostProcessingResult {
  transcription: string;
}

export interface ImplementationReviewGenerationInput {
  task: string;
  patch: string;
  maxFindings: number;
  modelSelection: ModelSelection;
  /** The approved `implementationReviewDestination` id. The provider refuses to send elsewhere. */
  destination: string;
  projectId?: ProjectId | null | undefined;
}

export interface ImplementationReviewGenerationResult {
  readonly verdict: "clean" | "findings";
  readonly findings: ReadonlyArray<{
    readonly priority: ImplementationReviewPriority;
    readonly path: string;
    readonly line: number | null;
    readonly title: string;
    readonly detail: string;
  }>;
}

export interface ProviderTextGeneration {
  /**
   * Present only where the provider can prove the review ran sealed: no tools, no checkout, no
   * project configuration, and an answer from exactly the requested model.
   */
  readonly generateImplementationReview?: (
    input: ImplementationReviewGenerationInput,
  ) => Effect.Effect<ImplementationReviewGenerationResult, TextGenerationError>;

  /** A side question is private to the assignment and must run without tools or session history. */
  readonly generateSideReply?: (input: {
    readonly prompt: string;
    readonly modelSelection: ModelSelection;
    readonly destination: string;
    readonly projectId: ProjectId;
  }) => Effect.Effect<{ readonly text: string }, TextGenerationError>;

  readonly generateStudioProposal: (input: {
    cwd: string;
    prompt: string;
    projectId: ProjectId;
    modelSelection: ModelSelection;
    /** Fail rather than fall back to another model when `modelSelection` cannot run. */
    exact?: boolean;
  }) => Effect.Effect<StudioProposal, TextGenerationError>;

  readonly generateTranscriptionPostProcessing: (
    input: TranscriptionPostProcessingInput,
  ) => Effect.Effect<TranscriptionPostProcessingResult, TextGenerationError>;

  readonly generateCommitMessage: (
    input: CommitMessageGenerationInput,
  ) => Effect.Effect<CommitMessageGenerationResult, TextGenerationError>;

  readonly generatePrContent: (
    input: PrContentGenerationInput,
  ) => Effect.Effect<PrContentGenerationResult, TextGenerationError>;

  readonly generateBranchName: (
    input: BranchNameGenerationInput,
  ) => Effect.Effect<BranchNameGenerationResult, TextGenerationError>;

  readonly generateThreadTitle: (
    input: ThreadTitleGenerationInput,
  ) => Effect.Effect<ThreadTitleGenerationResult, TextGenerationError>;

  readonly generateReviewGuide: (
    input: ReviewGuideGenerationInput,
  ) => Effect.Effect<ReviewGuideGenerationResult, TextGenerationError>;
}
