import type { LeadWorker, ThreadId } from "@t3tools/contracts";

/**
 * Whether a thread's title comes from a private chat or task. Forks copy the title, so pass the root.
 * The launch branch still marks a Lead's worker after the Lead stops or while its directory can't be read.
 */
export function isPrivateWork(input: {
  readonly rootThreadId: ThreadId;
  readonly branch: string | null;
  readonly home: boolean;
  readonly workers: ReadonlyArray<Pick<LeadWorker, "threadId">> | undefined;
}): boolean {
  return (
    input.home ||
    input.rootThreadId.startsWith("repair-") ||
    input.branch === `lead/${input.rootThreadId}` ||
    input.workers?.some((worker) => worker.threadId === input.rootThreadId) === true
  );
}
