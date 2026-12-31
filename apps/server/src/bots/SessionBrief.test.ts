import { assert, it } from "@effect/vitest";
import { BotHandoff, NodeId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { sessionBrief } from "./SessionBrief.ts";

const isBrief = Schema.is(BotHandoff);
const leadId = "5eaa16c9-aa62-4918-8352-248e53024fe7";
const projectId = ProjectId.make("cue");
const request = { createdBy: "user", role: "user", text: "Fix export." } as const;
const assignment = {
  id: NodeId.make("job"),
  title: "Check captions",
  origin: "app_owned",
  status: "running",
  prompt: "private prompt",
  result: "private raw output",
  botAssignment: {
    lead: { id: leadId, revision: 1 },
    projectId,
    sourceRevision: "a".repeat(40),
    automatic: true,
  },
} as const;
const base = {
  leadId,
  projectId,
  sourceRunId: RunId.make("run"),
  title: "Caption export",
  branch: "fix/captions",
  messages: [request],
  files: ["export.ts", "export.ts"],
  tasks: [assignment],
  result: "Still working.",
  shared: "Approved excerpt",
  checkpoint: "abc",
};
it("freezes a bounded snapshot of the lead’s own work before results arrive", () => {
  const snapshot = sessionBrief({
    ...base,
    messages: [
      request,
      { ...request, text: "Keep audio." },
      { ...request, senderThreadId: ThreadId.make("elsewhere"), text: "private remote" },
      { ...request, createdBy: "system", text: "private tool" },
    ],
    tasks: [
      assignment,
      {
        ...assignment,
        botAssignment: { ...assignment.botAssignment, projectId: ProjectId.make("another") },
      },
    ],
  });
  assert.isTrue(isBrief(snapshot));
  assert.deepEqual(snapshot.files, ["export.ts"]);
  assert.equal(snapshot.goal, request.text);
  assert.equal(snapshot.request, "Keep audio.");
  assert.equal(snapshot.next, "check");
  assert.equal(snapshot.result, undefined);
  assert.equal(snapshot.jobs.length, 1);
  assert.equal(snapshot.jobs[0]?.state, "working");
  assert.notInclude(JSON.stringify(snapshot), "private");
});
it("a manual edit replaces earlier prose and preserves stopped work", () => {
  const brief = sessionBrief({
    ...base,
    manual: "Only look at audio.",
    tasks: [{ ...assignment, status: "cancelled" }],
  });
  assert.equal(brief.next, "paused");
  assert.equal(brief.shared, undefined);
  assert.equal(brief.result, undefined);
  const next = sessionBrief({ ...base, previous: brief, tasks: [] });
  assert.equal(next.goal, "Only look at audio.");
  assert.equal(next.request, request.text);
  assert.equal(next.result, base.result);
  assert.equal(next.next, "review");
});
it("bounds repeated sessions, preserving live assignments and exact paths", () => {
  const snapshot = sessionBrief({
    ...base,
    messages: [{ ...request, text: "x".repeat(238) + "🙂".repeat(4000) }],
    files: [" bad ", " ", "x".repeat(921), "x.ts"],
    tasks: [
      ...Array.from({ length: 10 }, () => ({ ...assignment, status: "completed" as const })),
      assignment,
    ],
  });
  assert.isTrue(isBrief(snapshot));
  assert.equal(snapshot.goal, "x".repeat(238) + "…");
  assert.equal(snapshot.jobs.length, 8);
  assert.equal(snapshot.jobs[0]?.state, "working");
  assert.deepEqual(snapshot.files, ["x.ts"]);
});
