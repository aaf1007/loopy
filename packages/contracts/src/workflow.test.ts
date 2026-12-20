import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { WorkflowBatchPreviewInput, WorkflowBatchStartInput } from "./workflow.ts";
import { StudioRunRef } from "./studio.ts";

const valid = Schema.is(WorkflowBatchStartInput);
const validPreview = Schema.is(WorkflowBatchPreviewInput);
const source = { environmentId: "laptop", projectId: "source", id: "review", revision: 3 };
const target = { environmentId: "vps", projectId: "app", workspaceRoot: "/code/app" };
const confirm = {
  ...source,
  batchId: "id-123",
  profileName: "Team",
  request: "Review",
  targets: [{ ...target, fingerprint: "f".repeat(64) }],
};
it("requires explicit confirmed targets, a request and an unambiguous batch key", () => {
  expect(valid(confirm)).toBe(true);
  expect(validPreview({ ...source, targets: [target] })).toBe(true);
  for (const patch of [
    { targets: [] },
    { targets: [target] },
    { request: "  " },
    { revision: 0 },
    { batchId: "a_0_1" },
    { targets: Array.from({ length: 101 }, () => confirm.targets[0]) },
  ])
    expect(valid({ ...confirm, ...patch })).toBe(false);
});
it("keeps old Studio history readable and preserves a linked destination separately from the source", () => {
  const ref = { workflowId: "review", projectId: "source", revision: 3, snapshotId: "request" };
  const decode = Schema.decodeUnknownSync(StudioRunRef);
  expect(decode(ref)).toEqual(ref);
  const batch = {
    batchId: "id-123",
    profileName: "Team",
    count: 2,
    index: 1,
    attempt: 0,
    target: { environmentId: "vps", projectId: "app", title: "API", host: "VPS" },
  };
  expect(decode({ ...ref, batch })).toEqual({ ...ref, batch });
});
