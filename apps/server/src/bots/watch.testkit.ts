import { proposal } from "./repair.testkit.ts";
import type * as Store from "./ProjectWatchStore.ts";

export const record: Store.WatchRecord = {
  version: 0,
  slot: null,
  report: null,
  plan: {
    id: proposal.id,
    owner: proposal.origin,
    projectId: proposal.projectId,
    projectTitle: proposal.projectTitle,
    workspaceRoot: proposal.workspaceRoot,
    revision: 1,
    timeZone: "America/Los_Angeles",
    activeSince: proposal.createdAt,
    expiresAt: "2027-01-04T07:00:00.000Z",
    reviewUntil: proposal.expiresAt,
    check: { path: "cart.ts", expectation: "contains", text: "total = 50" },
    state: "active",
  },
};
