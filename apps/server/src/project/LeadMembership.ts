import type { ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import type * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

type Change<A> = Effect.Effect<A, SqlError.SqlError>;

export class LeadMembership extends Context.Service<
  LeadMembership,
  {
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
    advance,
    removeThread,
    removeProject,
    observe: (read) => updates.stream(key, read),
  });
});

export const layer = Layer.effect(LeadMembership, make);
