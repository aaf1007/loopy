import { BotError, type TeamRequest, type TeamPreview, type TeamJob } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { OrchestratorV2Shape } from "../orchestration-v2/Orchestrator.ts";
import type { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import type { ServerSettingsService } from "../serverSettings.ts";
import type { BotService } from "./BotService.ts";
import type * as RepairAuthority from "./RepairAuthority.ts";
import * as Recipient from "./TeamRecipient.ts";
import type * as Source from "./TeamSource.ts";
import { hash } from "./checkout/Checkout.ts";
import { denied } from "./checkout/FixAuthority.ts";
import { conflict } from "./checkout/FixStore.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const teamWorkspace = (root: string | undefined, worktree: string | null) =>
  encode([root, worktree]).pipe(Effect.map(hash));
const isBotError = Schema.is(BotError);
const guard = (cause: unknown) => (isBotError(cause) ? cause : denied());

export function make({
  bots,
  engine,
  settings,
  providers,
  project,
  source,
}: {
  bots: Pick<BotService["Service"], "teamRoster">;
  engine: Pick<OrchestratorV2Shape, "getThreadShell">;
  settings: Pick<ServerSettingsService["Service"], "getSettings">;
  providers: Pick<ProviderRegistry["Service"], "getProviders">;
  project: Effect.Success<typeof RepairAuthority.make>["project"];
  source: Effect.Success<typeof Source.make>;
}) {
  const scope = Effect.fn("TeamAuthority.scope")(function* (request: TeamRequest) {
    const thread = request.threadId ? yield* engine.getThreadShell(request.threadId) : null;
    const roster = yield* bots.teamRoster(request, thread);
    const current = request.projectId ? yield* project(request.projectId) : null;
    const worktree = thread?.worktreePath ?? null;
    const workspace = yield* teamWorkspace(current?.workspaceRoot, worktree);
    return { roster, current, worktree, workspace, busy: !!thread?.activeRunId };
  }, Effect.mapError(guard));

  const visible = Effect.fn("TeamAuthority.visible")(function* (job: TeamJob) {
    const current = yield* scope(job.request);
    if (current.workspace !== job.plan.workspace) return yield* denied();
  });

  const recipient = Effect.fn("TeamAuthority.recipient")(function* (request: TeamRequest) {
    return yield* Recipient.resolve(
      yield* settings.getSettings,
      yield* providers.getProviders,
      request,
    );
  }, Effect.mapError(guard));

  const prepare = Effect.fn("TeamAuthority.prepare")(function* (request: TeamRequest) {
    const { roster, current, worktree, workspace, busy } = yield* scope(request);
    if (busy) return yield* conflict();
    const { account, host } = yield* recipient(request);
    const coding = request.briefs.filter((brief) =>
      roster.members.some((member) => member.id === brief.member.id && member.kind === "coding"),
    );
    if (coding.length && !current) return yield* denied();
    const snapshot =
      current && coding.length ? yield* source.read(current.workspaceRoot, worktree, coding) : null;
    const files = snapshot?.files ?? [];
    const members = roster.members.map((member) => ({
      ...member,
      file: files.find((f) => f.memberId === member.id)?.file ?? null,
    }));
    const projectTitle = current?.projectTitle ?? null;
    const fingerprint = hash(
      yield* encode([request, roster, projectTitle, workspace, snapshot, account]),
    );
    const preview: TeamPreview = {
      plan: {
        workspace,
        fingerprint,
        host,
        leadName: roster.leadName,
        projectTitle,
        members,
        sourceRevision: snapshot?.revision ?? null,
      },
      files: files.map(({ memberId, text }) => ({ memberId, text })),
    };
    const verify = Effect.gen(function* () {
      if ((yield* scope(request)).workspace !== workspace) return yield* denied();
      if ((yield* recipient(request)).account !== account) return yield* conflict();
    });
    yield* verify;
    return { preview, verify };
  }, Effect.mapError(guard));
  return { prepare, visible };
}
