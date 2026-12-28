import * as Arr from "effect/Array";
import {
  LeadAssignment,
  type LeadWorker,
  ThreadLeadError,
  type ThreadLead,
  type ThreadLeadSnapshot,
  type ThreadLeadWrite,
  type ThreadId,
  type ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import * as LeadWorkers from "./LeadWorkers.ts";
import * as LeadMembership from "./LeadMembership.ts";
import { ManagedProjectFolders } from "./ManagedProjectFolders.ts";

export class ThreadLeads extends Context.Service<
  ThreadLeads,
  {
    readonly read: Effect.Effect<ThreadLeadSnapshot, ThreadLeadError>;
    readonly subscribe: Stream.Stream<ThreadLeadSnapshot, ThreadLeadError>;
    readonly write: (input: ThreadLeadWrite) => Effect.Effect<void, ThreadLeadError>;
  }
>()("t3/project/ThreadLeads") {}

const decodeAssignment = Schema.decodeUnknownEffect(Schema.fromJsonString(LeadAssignment));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const approveWorkers = yield* LeadWorkers.make;
  const membership = yield* LeadMembership.LeadMembership;
  const environmentId = yield* (yield* ServerEnvironmentIdentity).getEnvironmentId;
  const folders = yield* ManagedProjectFolders;
  const revision = sql<{ revision: number }>`SELECT revision FROM thread_lead_revision`.pipe(
    Effect.map((rows) => rows[0]!.revision),
  );
  const eligible = (scratch: string | null) => sql`
    SELECT t.thread_id, t.project_id FROM orchestration_v2_projection_threads t
    WHERE t.archived_at IS NULL AND t.deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM projection_projects p WHERE p.project_id = t.project_id
          AND p.archived_at IS NULL AND p.deleted_at IS NULL AND p.workspace_root IS NOT ${scratch}
      )
      AND CASE WHEN json_valid(t.payload_json) THEN
        json_extract(t.payload_json, '$.bot.home') IS NOT 1 AND
        json_extract(t.payload_json, '$.delegatedFrom') IS NULL AND
        json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent' AND
        json_extract(t.payload_json, '$.lineage.sideChat') IS NOT 1 AND
        json_extract(t.payload_json, '$.lineage.workflowStep') IS NOT 1
      ELSE 0 END
  `;

  const read = Effect.fn("ThreadLeads.read")(
    function* () {
      const scratch = Option.getOrNull(yield* folders.scratchRoot);
      const rows = yield* sql<{
        directoryRevision: number;
        threadId: ThreadId | null;
        projectId: ProjectId;
        goal: string;
        completed: number;
        revision: number;
        member: ThreadId | null;
        worker: string | null;
        runId: LeadWorker["runId"];
        status: LeadWorker["status"];
      }>`
        WITH eligible AS NOT MATERIALIZED (${eligible(scratch)})
        SELECT clock.revision AS directoryRevision, l.thread_id AS threadId, l.project_id AS projectId,
          l.goal, l.completed, l.revision, link.thread_id AS member,
          link.worker_json AS worker, link.run_id AS runId, r.status
        FROM thread_lead_revision clock
        LEFT JOIN thread_leads l ON EXISTS (
          SELECT 1 FROM eligible WHERE thread_id = l.thread_id AND project_id = l.project_id
        )
        LEFT JOIN thread_lead_links link ON link.lead_id = l.thread_id AND (
          (link.worker_json IS NOT NULL AND link.run_id IS NULL) OR EXISTS (
            SELECT 1 FROM eligible WHERE thread_id = link.thread_id AND project_id = l.project_id
          )
        )
        LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = link.run_id AND r.thread_id = link.thread_id
        ORDER BY l.thread_id, link.rowid
      `;
      const leads = new Map<
        ThreadId,
        Omit<ThreadLead, "workers" | "linkedThreadIds"> & {
          linkedThreadIds: ThreadId[];
          workers?: LeadWorker[];
        }
      >();
      for (const {
        threadId,
        projectId,
        revision,
        goal,
        member,
        completed,
        worker,
        runId,
        status,
      } of rows) {
        if (threadId === null) continue;
        let lead = leads.get(threadId);
        if (!lead) {
          lead = {
            threadId,
            projectId,
            revision,
            goal,
            completed: completed === 1,
            linkedThreadIds: [],
          };
          leads.set(threadId, lead);
        }
        if (worker !== null) {
          const assignment = yield* decodeAssignment(worker);
          (lead.workers ??= []).push({
            ...assignment,
            threadId: runId === null ? null : member,
            runId,
            status,
          });
          if (runId === null) continue;
        }
        if (member !== null) lead.linkedThreadIds.push(member);
      }
      return { revision: rows[0]!.directoryRevision, leads: [...leads.values()] };
    },
    Effect.mapError(() => new ThreadLeadError({ reason: "storage" })),
  );

  const write = Effect.fn("ThreadLeads.write")(
    function* (input: ThreadLeadWrite) {
      const { thread, projectId, change, expectedRevision } = input;
      const { threadId } = thread;
      const links = "links" in change ? change.links : [];
      const ids = [threadId, ...links.map((link) => link.threadId)];
      if (
        thread.environmentId !== environmentId ||
        links.some((link) => link.environmentId !== environmentId) ||
        new Set(ids).size !== ids.length
      ) {
        return yield* new ThreadLeadError({ reason: "unavailable" });
      }
      const scratch = Option.getOrNull(yield* folders.scratchRoot);
      const accessible = sql`
        SELECT thread_id FROM (${eligible(scratch)})
        WHERE project_id = ${projectId} AND ${sql.in("thread_id", ids)}
      `;
      if (change.type === "approveWorkers") {
        return yield* approveWorkers({ ...input, change }, accessible);
      }
      yield* sql.withTransaction(
        Effect.gen(function* () {
          if ((yield* accessible).length !== ids.length)
            return yield* new ThreadLeadError({ reason: "unavailable" });
          const [current] = yield* sql<{ revision: number; completed: number }>`
            SELECT revision, completed FROM thread_leads
            WHERE thread_id = ${threadId} AND project_id = ${projectId}
          `;
          // Promotion compares the directory revision so a delayed retry cannot resurrect a stopped Lead.
          if (
            change.type === "promote"
              ? current || expectedRevision !== (yield* revision)
              : current?.revision !== expectedRevision
          ) {
            return yield* new ThreadLeadError({ reason: "conflict" });
          }
          if (change.type === "stop") {
            yield* membership.removeThread(threadId);
            return;
          }
          if (!("links" in change)) {
            const completed = change.type === "complete" ? 1 : 0;
            if (current?.completed === completed)
              return yield* new ThreadLeadError({ reason: "conflict" });
            const next = yield* membership.advance;
            yield* sql`UPDATE thread_leads SET completed = ${completed}, revision = ${next} WHERE thread_id = ${threadId}`;
            return;
          }
          const conflicts = yield* sql`
            SELECT thread_id FROM thread_leads WHERE ${sql.in("thread_id", ids)} AND thread_id <> ${threadId}
            UNION ALL
            SELECT thread_id FROM thread_lead_links WHERE ${sql.in("thread_id", ids)} AND lead_id <> ${threadId}
          `;
          if (conflicts.length) return yield* new ThreadLeadError({ reason: "conflict" });
          const next = yield* membership.advance;
          yield* sql`
            INSERT INTO thread_leads (thread_id, project_id, revision, goal, completed)
            VALUES (${threadId}, ${projectId}, ${next}, ${change.goal}, 0)
            ON CONFLICT(thread_id) DO UPDATE SET revision = excluded.revision, goal = excluded.goal
          `;
          yield* sql`DELETE FROM thread_lead_links WHERE lead_id = ${threadId}
            AND NOT ${sql.in("thread_id", ids)}`;
          const rows = links.map((link) => ({ thread_id: link.threadId, lead_id: threadId }));
          if (Arr.isArrayNonEmpty(rows)) {
            yield* sql`INSERT INTO thread_lead_links ${sql.insert(rows)} ON CONFLICT(thread_id) DO NOTHING`;
          }
        }),
      );
    },
    Effect.mapError((error) =>
      error._tag === "ThreadLeadError" ? error : new ThreadLeadError({ reason: "storage" }),
    ),
  );

  return ThreadLeads.of({ read: read(), subscribe: membership.observe(read()), write });
});

export const layer = Layer.effect(ThreadLeads, make).pipe(Layer.provide(LeadMembership.layer));
