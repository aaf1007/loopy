import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { ThreadId } from "./baseSchemas.ts";
import { TeamAction, TeamRequest, teamJobActive, teamLocationKey } from "./teamRequests.ts";

const id = (n: number) => `1364f8ad-b655-47a5-abc2-602211dacdd${n}`;
const brief = (n: number) => ({
  member: { id: id(n), revision: 1 },
  text: "Review the invite flow.",
});
const digest = "a".repeat(64);
const request = {
  id: id(0),
  lead: { id: id(1), revision: 3 },
  threadId: null,
  draft: true,
  projectId: "proj",
  model: { instanceId: "local", model: "writer", destination: digest },
  briefs: [{ ...brief(2), file: "src/invite.ts" }, brief(3)],
};
const valid = Schema.is(TeamRequest);
const validAction = Schema.is(TeamAction);

it("requires the approval to name this model destination and a reviewed plan", () => {
  const action = { action: "start", request, fingerprint: digest };
  expect(validAction(action)).toBe(true);
  expect(validAction({ ...action, fingerprint: "" })).toBe(false);
  expect(valid({ ...request, model: { ...request.model, destination: "" } })).toBe(false);
});

it.each([
  ["empty", []],
  ["two assignments for the same identity", [brief(2), brief(2)]],
  ["too many teammates", [2, 3, 4, 5].map(brief)],
  ["blank brief", [{ ...brief(2), text: "  " }]],
  ["long brief", [{ ...brief(2), text: "a".repeat(541) }]],
  ["outside the project", [{ ...brief(2), file: "../notes.txt" }]],
  ["hidden file", [{ ...brief(2), file: "app/.env" }]],
] as const)("rejects %s", (_, briefs) => {
  expect(valid({ ...request, briefs })).toBe(false);
});

it("separates personal, project and other lead conversations", () => {
  const leadId = id(1);
  const locations = [
    { leadId, threadId: null },
    { leadId, threadId: ThreadId.make("one") },
    { leadId, threadId: ThreadId.make("two") },
    { leadId: id(2), threadId: null },
  ];
  expect(new Set(locations.map(teamLocationKey)).size).toBe(locations.length);
});

it("keeps Stop available while the lead reviews, including after all replies arrive", () => {
  expect(teamJobActive({ phase: "reviewing" })).toBe(true);
  for (const phase of ["completed", "stopped", "interrupted", "partial", "failed"] as const)
    expect(teamJobActive({ phase })).toBe(false);
});

it("restricts research to the lead and up to three supplied excerpts in Home", () => {
  const source = { title: "Minutes", text: "The release is set for May." };
  const own = { member: request.lead, text: "When is the release?" };
  const research = { ...request, projectId: null, briefs: [own], research: [source] };
  expect(valid(research)).toBe(true);
  for (const change of [
    { threadId: "another" },
    { projectId: "another" },
    { briefs: [own, brief(2)] },
    { briefs: [brief(2)] },
    { briefs: [{ ...own, member: { ...request.lead, revision: 2 } }] },
    { briefs: [{ ...own, file: "notes.txt" }] },
    { research: [] },
    { research: [source, source, source, source] },
    { research: [{ ...source, title: "" }] },
    { research: [{ ...source, text: "a".repeat(3001) }] },
  ])
    expect(valid({ ...research, ...change })).toBe(false);
});
