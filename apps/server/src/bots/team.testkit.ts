import { ProjectId, ProviderInstanceId, type TeamJob, type TeamPreview } from "@t3tools/contracts";

const id = (n: number) => `823c3dfb-0a77-4ee2-9521-a42ef4d9b7a${n}`;
const scout = { id: id(2), revision: 1 };
const echo = { id: id(3), revision: 1 };
export const teamJob: TeamJob = {
  createdAt: "2026-12-31T06:12:00.000Z",
  request: {
    id: id(0),
    threadId: null,
    draft: true,
    lead: { id: id(1), revision: 1 },
    projectId: ProjectId.make("snoodle"),
    model: {
      instanceId: ProviderInstanceId.make("local"),
      model: "writer",
      destination: "e".repeat(64),
    },
    briefs: [
      { member: scout, text: "Explain the expired invite." },
      { member: echo, text: "Draft a thank-you to Sam." },
    ],
  },
  plan: {
    workspace: "b".repeat(64),
    fingerprint: "f".repeat(64),
    host: "localhost",
    leadName: "Loopy",
    projectTitle: "Snoodle",
    sourceRevision: "a".repeat(40),
    members: [
      { ...scout, name: "Scout", kind: "coding", role: "Reviewer", file: "invite.ts" },
      { ...echo, name: "Echo", kind: "bot", role: "Writer", file: null },
    ],
  },
  phase: "running",
  review: null,
  steps: [scout, echo].map((member) => ({ memberId: member.id, phase: "queued", result: null })),
};
export const preview: TeamPreview = {
  plan: teamJob.plan,
  files: [{ memberId: scout.id, text: "const marker = 'source-only';" }],
};

export const research = {
  ...teamJob.request,
  projectId: null,
  briefs: [{ member: teamJob.request.lead, text: "When do captions ship?" }],
  research: [{ title: "Roadmap", text: "Captions will ship in May." }],
};
