import { assert, it } from "@effect/vitest";
import {
  BotError,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  type TeamRequest,
  type TextGeneratorConfig,
} from "@t3tools/contracts";
import { textGeneratorReviewDestination } from "@t3tools/shared/implementationReview";
import * as Effect from "effect/Effect";
import { make } from "./TeamAuthority.ts";

const instanceId = ProviderInstanceId.make("local");
const config: TextGeneratorConfig = {
  kind: "openaiCompatible",
  enabled: true,
  baseUrl: "http://127.0.0.1:8123",
  apiKey: "fixture",
};
const member = { id: "scout", revision: 1 };
const echo = { id: "echo", revision: 1 };
const request: TeamRequest = {
  id: "request",
  lead: { id: "loopy", revision: 2 },
  threadId: null,
  draft: true,
  projectId: ProjectId.make("shop"),
  model: { instanceId, model: "small", destination: textGeneratorReviewDestination(config).id },
  briefs: [
    { member, text: "Check cart" },
    { member: echo, text: "Draft a reply." },
  ],
};
it.effect("pins the source, each recipient, the exact briefs and the account before sharing", () =>
  Effect.gen(function* () {
    let revision = "a".repeat(40);
    let workspaceRoot = "/shop";
    let allowed = true;
    let key = config.apiKey;
    const auth = make({
      bots: {
        teamRoster: () =>
          allowed
            ? Effect.succeed({
                leadName: "Loopy",
                members: [
                  { ...member, kind: "coding" as const, name: "Scout", role: "Inspect" },
                  { ...echo, kind: "bot" as const, name: "Echo", role: "Draft" },
                ],
              })
            : Effect.fail(new BotError({ code: "denied", message: "removed" })),
      },
      engine: { getThreadShell: () => Effect.succeed(null) },
      providers: { getProviders: Effect.succeed([]) },
      project: () => Effect.succeed({ projectTitle: "Cart", workspaceRoot }),
      settings: {
        getSettings: Effect.sync(() => ({
          ...DEFAULT_SERVER_SETTINGS,
          textGenerators: { [instanceId]: { ...config, apiKey: key } },
        })),
      },
      source: {
        read: (root, worktree, briefs) =>
          Effect.sync(() => {
            assert.strictEqual(root, workspaceRoot);
            assert.isNull(worktree);
            assert.deepEqual(
              briefs.map((brief) => brief.member.id),
              [member.id],
            );
            return {
              identity: "checkout",
              revision,
              files: [{ memberId: member.id, text: "return false", file: "cart.ts" }],
            };
          }),
      },
    });
    const { preview, verify } = yield* auth.prepare(request);
    assert.deepEqual(
      preview.plan.members.map((m) => m.file),
      ["cart.ts", null],
    );
    assert.deepEqual(preview.files, [{ memberId: "scout", text: "return false" }]);
    const seal = preview.plan.fingerprint;
    const sealFor = (value: TeamRequest) =>
      auth.prepare(value).pipe(Effect.map(({ preview }) => preview.plan.fingerprint));
    assert.strictEqual(yield* sealFor(request), seal);
    const research = {
      ...request,
      threadId: null,
      projectId: null,
      briefs: [{ member: request.lead, text: "When?" }],
      research: [{ title: "Notes", text: "May" }],
    };
    const approved = yield* sealFor(research);
    for (const source of [
      { title: "New", text: "May" },
      { title: "Notes", text: "June" },
    ])
      assert.notEqual(yield* sealFor({ ...research, research: [source] }), approved);
    assert.notEqual(
      yield* sealFor({
        ...request,
        briefs: request.briefs.map((b) => ({ ...b, text: "Changed" })),
      }),
      seal,
    );
    revision = "b".repeat(40);
    assert.notEqual(yield* sealFor(request), seal);
    yield* verify;
    key = "changed";
    assert.strictEqual((yield* Effect.flip(verify)).code, "conflict");
    key = config.apiKey;
    workspaceRoot = "/other";
    assert.strictEqual((yield* Effect.flip(verify)).code, "denied");
    workspaceRoot = "/shop";
    allowed = false;
    assert.strictEqual((yield* Effect.flip(verify)).code, "denied");
  }),
);
