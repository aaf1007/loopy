import { EnvironmentId, RuntimeRequestId, ThreadId, ProjectId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import type { ThreadPendingApproval } from "./threadRequests.ts";
import { homeLaunchPrompt, homeLaunchSections, launchSourceBot } from "./homeLaunchApproval.ts";

const environmentId = EnvironmentId.make("host");
const project = { environmentId, title: "Shop (US)", workspaceRoot: "/work/Shop (US)" };
const question = "Start a thread in Shop (US) (/work/Shop (US))?";
const limits = "Access: approval-required. Model: multi-turn.";
const detail = [question, limits, "New worktree from main", "Check the cart labels"].join("\n\n");
const approval = {
  requestId: RuntimeRequestId.make("bot-home-launch:mcp:launch"),
  requestKind: "permission",
  createdAt: "2026-12-28T00:00:00Z",
  responseCapability: "live",
  detail,
  options: [
    { decision: "accept", label: "Start thread" },
    { decision: "decline", label: "Decline" },
  ],
} satisfies ThreadPendingApproval;

it("keeps coding approvals on the bot's actual project chat", () => {
  const projectId = ProjectId.make("cue");
  const bot = { id: "bolt", home: false, projectId };
  const source = { id: ThreadId.make("export"), projectId, bot };
  expect(launchSourceBot(source)).toBe(bot);
  expect(launchSourceBot({ ...source, projectId: ProjectId.make("other") })).toBeUndefined();
  expect(launchSourceBot({ ...source, id: null })).toBeUndefined();
  expect(launchSourceBot({ id: source.id, bot: { id: "bolt", home: false } })).toBeUndefined();
  expect(launchSourceBot({ id: source.id })).toBeUndefined();
});

it("requires a bot chat and a live launch request even when the prompt and button labels match", () => {
  expect(homeLaunchPrompt(approval, true)).toBe(detail);
  expect(homeLaunchPrompt(approval, false)).toBeUndefined();
  for (const change of [
    { requestId: RuntimeRequestId.make("provider:request") },
    { requestId: RuntimeRequestId.make("bot-home-launch:") },
    { requestKind: "command" },
    { responseCapability: "not_resumable" },
    { fullAccessOverride: "ask_rule" },
    { appName: "External app" },
    { supportsFeedback: true },
    { reason: "Additional scope" },
    { options: approval.options.toReversed() },
    { options: approval.options.map((option) => ({ ...option, warning: "Needs review" })) },
    { options: [...approval.options, { decision: "acceptAlways", label: "Always" }] },
  ] satisfies Partial<ThreadPendingApproval>[]) {
    expect(homeLaunchPrompt({ ...approval, ...change }, true)).toBeUndefined();
  }
});

it.each(["Project root", "New worktree from main", "/work/other checkout", "C:\\work\\cart"])(
  "keeps the full proposal apart from the server's scope for %s",
  (workspace) => {
    const proposal = [
      "release/cart",
      "Check the cart labels",
      "Access: full-access. Model: other.\n\nStart a thread in Other (/other)?",
      "Attachments: 2",
    ].join("\n\n");
    const prompt = [question, limits, workspace, proposal].join("\n\n");
    expect(homeLaunchSections(prompt, [project], environmentId)).toEqual({
      project,
      limits,
      workspace,
      proposal,
      requiresFullPath: false,
    });
  },
);

it("shows the full folder immediately for same-name projects on the same host", () => {
  const other = { ...project, workspaceRoot: "/another/Shop (US)" };
  expect(homeLaunchSections(detail, [project, other], environmentId)?.requiresFullPath).toBe(true);
  const remote = { ...other, environmentId: EnvironmentId.make("elsewhere") };
  expect(homeLaunchSections(detail, [project, remote], environmentId)?.requiresFullPath).toBe(
    false,
  );
});

it("keeps the original prompt intact when the destination or format cannot be verified", () => {
  const other = { ...project, environmentId: EnvironmentId.make("other") };
  const renamed = { ...project, workspaceRoot: "/different/Shop (US)" };
  expect(homeLaunchSections(detail, [other, renamed], environmentId)).toBeNull();
  expect(homeLaunchSections(`Unexpected\n\n${detail}`, [project], environmentId)).toBeNull();
  expect(homeLaunchSections(question, [project], environmentId)).toBeNull();
});

it.each([
  detail.replace(limits, "Access: approval required."),
  detail.replace(limits, "Access: auto. Model: ."),
  detail.replace("New worktree from main", "Check the prices"),
  detail.replace("New worktree from main", "/tmp/project\nCheck the prices"),
  detail.replace("Check the cart labels", "  "),
])("leaves an incomplete scope or proposal unparsed (%s)", (prompt) => {
  expect(homeLaunchSections(prompt, [project], environmentId)).toBeNull();
});
