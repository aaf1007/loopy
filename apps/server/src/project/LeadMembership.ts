import type { ProjectId, ThreadId, RunId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

export const ApprovedLeadRevision = Context.Reference<number | undefined>(
  "t3/project/ApprovedLeadRevision",
  { defaultValue: () => undefined },
);

type Change<A> = Effect.Effect<A, SqlError.SqlError>;

export class LeadMembership extends Context.Service<
  LeadMembership,
  {
    readonly attach: (
      worker: ThreadId,
      run: RunId,
      revision: number,
      project: ProjectId,
    ) => Change<boolean>;
    readonly failLaunch: (threadId: ThreadId) => Change<void>;
    readonly refreshWorker: (threadId: ThreadId, runId: RunId) => Change<void>;
    readonly advance: Change<number>;
    readonly removeThread: (threadId: ThreadId) => Change<void>;
    readonly removeProject: (projectId: ProjectId) => Change<void>;
    readonly observe: <A, E>(read: Effect.Effect<A, E>) => Stream.Stream<A, E>;
  }
>()("t3/project/LeadMembership") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const updates = yield* Reactivity.make;
  const key = ["thread-leads"];
  const advance = Effect.gen(function* () {
    const [row] = yield* sql<{ revision: number }>`
      UPDATE thread_lead_revision SET revision = revision + 1 RETURNING revision
    `;
    yield* sql.afterCommit(updates.invalidate(key));
    return row!.revision;
  });

  const attach = Effect.fn("LeadMembership.attach")(function* (
    worker: ThreadId,
    run: RunId,
    revision: number,
    project: ProjectId,
  ) {
    const attached = yield* sql`
      UPDATE thread_lead_links SET run_id = ${run}
      WHERE thread_id = ${worker} AND worker_json IS NOT NULL AND run_id IS NULL
        AND EXISTS (SELECT 1 FROM thread_leads WHERE thread_id = thread_lead_links.lead_id
          AND revision = ${revision} AND project_id = ${project} AND completed = 0)
      RETURNING thread_id`;
    if (!attached.length) return false;
    yield* sql.afterCommit(updates.invalidate(key));
    return true;
  });

  const failLaunch = Effect.fn("LeadMembership.failLaunch")(function* (threadId: ThreadId) {
    // A launch may return an error after committing a conversation. Its recorded run wins.
    const failed = yield* sql`
      UPDATE thread_lead_links SET worker_json = json_set(worker_json, '$.launchFailed', json('true'))
      WHERE thread_id = ${threadId} AND worker_json IS NOT NULL AND run_id IS NULL
      RETURNING thread_id`;
    if (failed.length) yield* updates.invalidate(key);
  });

  const refreshWorker = Effect.fn("LeadMembership.refreshWorker")(function* (
    threadId: ThreadId,
    runId: RunId,
  ) {
    const linked =
      yield* sql`SELECT 1 FROM thread_lead_links WHERE thread_id = ${threadId} AND run_id = ${runId}`;
    if (linked.length) yield* sql.afterCommit(updates.invalidate(key));
  });

  const removeThread = Effect.fn("LeadMembership.removeThread")(function* (threadId: ThreadId) {
    const removed =
      yield* sql`DELETE FROM thread_leads WHERE thread_id = ${threadId} RETURNING thread_id`;
    if (removed.length) {
      yield* advance;
      return;
    }
    const [link] = yield* sql<{ lead_id: string }>`
      DELETE FROM thread_lead_links WHERE thread_id = ${threadId} RETURNING lead_id
    `;
    if (link) {
      const revision = yield* advance;
      yield* sql`UPDATE thread_leads SET revision = ${revision} WHERE thread_id = ${link.lead_id}`;
    }
  });

  const removeProject = Effect.fn("LeadMembership.removeProject")(function* (projectId: ProjectId) {
    const removed =
      yield* sql`DELETE FROM thread_leads WHERE project_id = ${projectId} RETURNING thread_id`;
    if (removed.length) yield* advance;
  });

  return LeadMembership.of({
    attach,
    failLaunch,
    refreshWorker,
    advance,
    removeThread,
    removeProject,
    observe: (read) => updates.stream(key, read),
  });
});

export const layer = Layer.effect(LeadMembership, make);
