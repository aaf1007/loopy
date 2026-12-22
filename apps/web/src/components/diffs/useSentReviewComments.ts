import { useAtomValue } from "@effect/atom-react";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { ComposerContextId, ScopedThreadRef, SentReviewComment } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { useShallow } from "zustand/react/shallow";

import { toastManager } from "~/components/ui/toast";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { reviewCommentContextId } from "~/lib/composerContextRecords";
import { reviewEnvironment } from "~/state/review";
import { useAtomCommand } from "~/state/use-atom-command";

const NO_SENT_COMMENTS = Atom.make<ReadonlyArray<SentReviewComment>>([]);

export type SetSentCommentResolved = (contextId: ComposerContextId, resolved: boolean) => void;

/** The thread's sent diff comments, apart from those the composer holds to send again. */
export function useSentReviewComments(
  threadRef: ScopedThreadRef | null,
  composerDraftTarget: ScopedThreadRef | DraftId,
): {
  readonly sentComments: ReadonlyArray<SentReviewComment>;
  /** Null for a session that may only read the thread. */
  readonly setResolved: SetSentCommentResolved | null;
} {
  const gt = useGT();
  const sent = useAtomValue(
    threadRef
      ? reviewEnvironment.sentComments({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        })
      : NO_SENT_COMMENTS,
  );
  const drafted = useComposerDraftStore(
    useShallow((store) =>
      (store.getComposerDraft(composerDraftTarget)?.reviewComments ?? []).map((comment) =>
        reviewCommentContextId(comment.id),
      ),
    ),
  );
  const canResolve = useAtomValue(
    reviewEnvironment.setCommentResolved.permissionAtom(threadRef?.environmentId ?? null),
  );
  const setCommentResolved = useAtomCommand(reviewEnvironment.setCommentResolved, {
    label: "resolve review comment",
  });

  return {
    sentComments: sent.filter(({ record }) => !drafted.includes(record.contextId)),
    setResolved:
      threadRef && canResolve
        ? (contextId, resolved) => {
            void setCommentResolved({
              environmentId: threadRef.environmentId,
              input: { threadId: threadRef.threadId, contextId, resolved },
            }).then((result) => {
              if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                toastManager.add({ type: "error", title: gt("Could not update the comment") });
              }
            });
          }
        : null,
  };
}
