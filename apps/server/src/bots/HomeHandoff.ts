import { CommandId, ThreadId } from "@t3tools/contracts";

// A worker can publish its first alert before the handoff card is recorded.
const prefix = "home-worker-";
export const homeWorkerId = (commandId: CommandId) => ThreadId.make(prefix + commandId);
export const isHomeWorker = (id: ThreadId) => id.startsWith(prefix);

/** The `thread_created` card Home records for a thread it launched, found again from that thread. */
export const homeCardCommandId = (threadId: ThreadId) => CommandId.make(`${threadId}:home-card`);
