import { ProjectId, ProviderInstanceId, type TeamJob } from "@t3tools/contracts";

export const scout = {
  id: "5eaa16c9-aa62-4918-8352-248e53024fe7",
  revision: 1,
  name: "Scout",
  role: "Testing",
  kind: "coding",
  file: "invite.ts",
} as const;
export const echo = {
  id: "ba062440-ac81-4dfe-a23c-d0a691c60cf7",
  revision: 1,
  name: "Echo",
  role: "Writing",
  kind: "bot",
  file: null,
} as const;

export const teamJob: TeamJob = {
  createdAt: "2026-12-15T09:00:00Z",
  request: {
    id: "229b932c-0d04-45b2-8703-dc1088327163",
    lead: { id: "6f9f3b8e-2d4c-4b7a-9e1f-0c5d2a7b8e41", revision: 1 },
    threadId: null,
    draft: false,
    projectId: ProjectId.make("project"),
    model: {
      instanceId: ProviderInstanceId.make("studio"),
      model: "Local",
      destination: "b".repeat(64),
    },
    briefs: [
      { member: { id: scout.id, revision: 1 }, text: "Check expired invites" },
      { member: { id: echo.id, revision: 1 }, text: "Draft a reply" },
    ],
  },
  plan: {
    host: "host.test",
    projectTitle: "Snoodle",
    sourceRevision: "a".repeat(40),
    workspace: "d".repeat(64),
    fingerprint: "e".repeat(64),
    leadName: "Loopy",
    members: [scout, echo],
  },
  steps: [scout, echo].map(({ id }) => ({ memberId: id, phase: "running", result: null })),
  phase: "running",
  review: null,
};
