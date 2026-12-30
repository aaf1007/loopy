import {
  acceptsWorkRevision,
  CommandId,
  LEAD_LINK_LIMIT,
  LeadAssignment,
  ThreadId,
  ThreadLeadError,
  ThreadLeadWrite,
  isProviderAvailable,
  supportsBotConnectors,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Bots from "../bots/BotService.ts";
import { isNativeMaintenanceCommand } from "../orchestration-v2/CommandPolicy.ts";
import * as Launch from "../orchestration-v2/ThreadLaunchService.ts";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as Providers from "../provider/ProviderRegistry.ts";
import * as Membership from "./LeadMembership.ts";

type Approval = ThreadLeadWrite & {
  change: Extract<ThreadLeadWrite["change"], { type: "approveWorkers" }>;
};
const encode = Schema.encodeEffect(Schema.fromJsonString(LeadAssignment));
const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(ThreadLeadWrite));
const unavailable = new ThreadLeadError({ reason: "unavailable" });
const conflict = new ThreadLeadError({ reason: "conflict" });
const workspaceStrategy = { type: "worktree", baseRef: "HEAD", startFromOrigin: false } as const;

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const membership = yield* Membership.LeadMembership;
  const bots = yield* Bots.BotService;
  const providers = yield* Providers.ProviderRegistry;
  const threads = yield* Threads.ThreadManagementService;
  const launches = yield* Launch.ThreadLaunchService;

  const prepare = Effect.fn("LeadWorkers.prepare")(
    function* (input: Approval) {
      const {
        thread,
        projectId,
        change: { tasks, requestId },
      } = input;
      const owner = yield* threads.getThreadShell(thread.threadId);
      if (!owner || owner.projectId !== projectId || (yield* launches.isNonGitProject(projectId)))
        return yield* unavailable;
      yield* launches.checkWorktreeBase({ projectId, workspaceStrategy });
      const instances = yield* providers.getProviders;
      const directory = tasks.some((task) => task.bot)
        ? Option.getOrNull(yield* Stream.runHead(bots.subscribe))
        : null;

      return yield* Effect.forEach(tasks, (task) =>
        Effect.gen(function* () {
          const { bot, model, instanceId } = task;
          const selected = directory?.bots.find((item) => item.id === bot?.id);
          if (
            bot &&
            (!selected?.enabled ||
              selected.needsReview ||
              !acceptsWorkRevision(selected, bot.revision))
          )
            return yield* conflict;
          const provider = instances.find((instance) => instance.instanceId === instanceId);
          const selection = selected?.modelSelection ?? owner.modelSelection;
          const initialMessage = { text: task.task, attachments: [] };
          if (
            selection.instanceId !== instanceId ||
            selection.model !== model ||
            isNativeMaintenanceCommand(initialMessage) ||
            !provider?.enabled ||
            !provider.installed ||
            !isProviderAvailable(provider) ||
            provider.status === "error" ||
            provider.status === "disabled" ||
            provider.auth.status === "unauthenticated" ||
            provider.supportedRuntimeModes?.includes("approval-required") === false ||
            (selected?.toolCount && !supportsBotConnectors(provider.driver)) ||
            !(yield* threads.isProviderInstanceEnabledForProject({ projectId, instanceId }))
          )
            return yield* unavailable;

          const threadId = ThreadId.make(yield* random.uuidV4());
          const assignment = yield* encode({
            ...task,
            requestId,
            bot: selected && bot ? { ...bot, name: selected.name } : null,
          });
          const launch = launches.launch({
            commandId: CommandId.make(`lead-worker-${threadId}`),
            threadId,
            projectId,
            title: task.task,
            titleRenamed: true,
            modelSelection: selection,
            runtimeMode: "approval-required",
            interactionMode: "default",
            workspaceStrategy: { ...workspaceStrategy, branch: `lead/${threadId}` },
            ...(bot ? { bot: { id: bot.id, home: false }, expectedBotRevision: bot.revision } : {}),
            initialMessage,
            createdBy: "user",
            creationSource: "web",
          });
          return { threadId, assignment, launch };
        }),
      );
    },
    Effect.mapError((cause) => (cause._tag === "ThreadLeadError" ? cause : unavailable)),
  );

  return Effect.fn("ThreadLeads.approveWorkers")(function* (
    input: Approval,
    eligible: Effect.Effect<readonly unknown[], SqlError.SqlError>,
  ) {
    const {
      thread: { threadId },
      projectId,
      expectedRevision,
      change: { requestId, tasks },
    } = input;
    if (
      tasks.length < 2 ||
      tasks.length > 3 ||
      new Set(tasks.map(({ task }) => task.trim())).size !== tasks.length
    )
      return yield* unavailable;
    const fingerprint = Hex.encode(
      yield* digest.digest(Digest.sha256, new TextEncoder().encode(yield* encodeRequest(input))),
    );
    const replay = Effect.gen(function* () {
      const [receipt] = yield* sql<{ fingerprint: string }>`
        SELECT fingerprint FROM thread_lead_launches WHERE request_id = ${requestId}`;
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) return yield* conflict;
        return true;
      }
      const active = yield* sql`SELECT 1 FROM thread_leads WHERE thread_id = ${threadId}
        AND project_id = ${projectId} AND revision = ${expectedRevision} AND completed = 0`;
      if (!active.length || !(yield* eligible).length) return yield* conflict;
      return false;
    });
    if (yield* sql.withTransaction(replay)) return;
    const workers = yield* prepare(input);
    // Only the winner spends this approval. Retries observe its durable links, even after a crash
    // or a partial failure. A new launch always needs a fresh review of the new Lead revision.
    const revision = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (yield* replay) return null;
        const [links] = yield* sql<{
          count: number;
        }>`SELECT count(*) AS count FROM thread_lead_links
        WHERE lead_id = ${threadId}`;
        if (links!.count + tasks.length > LEAD_LINK_LIMIT) return yield* conflict;
        const next = yield* membership.advance;
        yield* sql`UPDATE thread_leads SET revision = ${next} WHERE thread_id = ${threadId}`;
        yield* sql`INSERT INTO thread_lead_launches (request_id, lead_id, fingerprint)
        VALUES (${requestId}, ${threadId}, ${fingerprint})`;
        for (const worker of workers) {
          yield* sql`INSERT INTO thread_lead_links (lead_id, thread_id, worker_json)
          VALUES (${threadId}, ${worker.threadId}, ${worker.assignment})`;
        }
        return next;
      }),
    );
    if (revision === null) return;
    yield* Effect.forEach(
      workers,
      ({ launch, threadId }) =>
        launch.pipe(
          Effect.provideService(Membership.ApprovedLeadRevision, revision),
          Effect.catch(() => membership.failLaunch(threadId)),
        ),
      { concurrency: "unbounded", discard: true },
    );
  }, Effect.uninterruptible);
});
