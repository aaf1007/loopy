import { CommandId, type ProjectId, ThreadId } from "@t3tools/contracts";

// A worker can publish its first alert before the handoff card is recorded.
const prefix = "home-worker-";
export const homeWorkerId = (commandId: CommandId) => ThreadId.make(prefix + commandId);
export const isHomeWorker = (id: ThreadId) => id.startsWith(prefix);

// A retry needs a new request id, but an approval must name the same destination and worker.
export const projectReviewKey = (projectId: ProjectId, threadId: ThreadId) =>
  `project:${JSON.stringify([projectId, threadId])}:`;

/** The `thread_created` card Home records for a thread it launched, found again from that thread. */
export const homeCardCommandId = (threadId: ThreadId) => CommandId.make(`${threadId}:home-card`);
