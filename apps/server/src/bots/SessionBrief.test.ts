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

it("keeps recent decisions, unresolved questions and exact file references through a second switch", () => {
  const decisions = ["Keep audio.", "Could this affect subtitles?", "Use the original timing."];
  const previous = sessionBrief({
    ...base,
    messages: [request, ...decisions.slice(0, 2).map((text) => ({ ...request, text }))],
  });
  const again = sessionBrief({
    ...base,
    previous,
    sourceRunId: RunId.make("again"),
    messages: [
      { ...request, createdBy: "agent", text: "private notes" },
      { ...request, text: decisions[2]! },
    ],
    files: ["captions.ts"],
    shared: undefined,
    checkpoint: undefined,
  });
  assert.equal(again.goal, request.text);
  assert.equal(again.request, decisions.join("\n"));
  assert.deepEqual(again.files, ["captions.ts", "export.ts"]);
  assert.isUndefined(again.checkpoint);
  assert.isUndefined(again.shared);
  const oldFormat = { ...again, request: "x".repeat(920) };
  const updated = sessionBrief({
    ...base,
    messages: [{ ...request, text: "Continue." }],
    previous: oldFormat,
  });
  assert.isTrue(isBrief(updated));
  assert.isTrue(updated.request?.endsWith("Continue."));
  assert.isTrue(isBrief(again));
  assert.notInclude(JSON.stringify(again), "private");
  for (const reset of [
    { projectId: ProjectId.make("other") },
    { leadId: "another" },
    { manual: "Only check cues." },
  ]) {
    const next = sessionBrief({ ...base, previous: again, ...reset });
    assert.isUndefined(next.request);
    assert.notInclude(next.files, "captions.ts");
  }
});

it("bounds recurring guidance and keeps new requests ahead of stale file references", () => {
  let previous = sessionBrief(base);
  for (let i = 1; i <= 24; i++) {
    const message = { ...request, text: `${i} ${"🙂".repeat(240)}` };
    previous = sessionBrief({
      ...base,
      sourceRunId: RunId.make(String(i)),
      previous,
      messages: [message, message],
      files: [`${i}.ts`],
    });
    assert.isTrue(isBrief(previous));
  }
  assert.deepEqual(
    previous.request?.split("\n").map((line) => line.split(" ")[0]),
    ["22", "23", "24"],
  );
  assert.equal(previous.files.length, 8);
  assert.equal(previous.files[0], "24.ts");
  assert.notMatch(previous.request!, /[\uD800-\uDBFF]…/);
  assert.equal(sessionBrief({ ...base, previous, branch: "elsewhere", files: [] }).files.length, 0);
});

it("keeps the lead's prose and closing question without replaying image URLs or shell blocks", () => {
  const question = "Should hidden captions be included in search?";
  const result = [
    "Fixed **captions** in [Cue](https://private.invalid).",
    "![Before](before.png) ![After](after.png)",
    "```shell\nprivate log output\n```",
    question,
  ].join("\n\n");
  const ready = { ...base, tasks: [] };
  assert.equal(sessionBrief({ ...ready, result }).result, "Fixed captions in Cue.\n" + question);
  assert.isUndefined(
    sessionBrief({ ...ready, result: "![Preview](file:///tmp/private.png)" }).result,
  );
  const long = sessionBrief({
    ...ready,
    result: "Updated the project. " + "Detail. ".repeat(80) + "\n\n" + question,
  });
  assert.isTrue(long.result?.startsWith("Updated the project."));
  assert.isTrue(long.result?.endsWith(question));
  assert.isAtMost(long.result!.length, 220);
});
