import {
  DELEGATED_WORK_MAX_TASKS,
  DelegatedTaskFeedback,
  DelegatedWork,
  type DelegatedWorkInput,
  type DelegatedWorkPullRequest,
  DelegatedWorkReadError,
  type DelegatedWorkTask,
  ForwardCompatibleArray,
  ThreadPullRequestLink,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/** Reads the evidence threads already hold about delegated tasks. It stores nothing of its own. */
export class DelegatedWorkQuery extends Context.Service<
  DelegatedWorkQuery,
  {
    readonly read: (
      input: DelegatedWorkInput,
    ) => Effect.Effect<DelegatedWork, DelegatedWorkReadError>;
  }
>()("t3/orchestration-v2/DelegatedWorkQuery") {}

interface TaskRow {
  readonly taskId: string;
  readonly parentThreadId: string;
  readonly childThreadId: string | null;
  readonly projectId: string;
  readonly status: string;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly role: string | null;
  readonly driver: string;
  readonly requestedModel: string | null;
  readonly remoteExecutedModel: string | null;
  readonly remoteEnvironmentId: string | null;
  readonly remoteThreadId: string | null;
  readonly feedback: string | null;
  readonly originalTaskId: string | null;
  readonly pullRequests: string | null;
}

interface TurnRow {
  readonly threadId: string;
  readonly taskId: string | null;
  readonly requestedAt: string;
  readonly model: string | null;
  readonly usageStatus: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}

const ENDED: ReadonlySet<string> = new Set(["completed", "failed", "cancelled", "interrupted"]);

const decodeFeedback = Schema.decodeUnknownOption(Schema.fromJsonString(DelegatedTaskFeedback));
const decodeLinks = Schema.decodeUnknownOption(
  Schema.fromJsonString(ForwardCompatibleArray(ThreadPullRequestLink)),
);
const encodeIds = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeDelegatedWork = Schema.decodeUnknownEffect(DelegatedWork);

/** Other layers of a stack are linked for navigation; the task did not work on them. */
function taskPullRequests(links: string | null): ReadonlyArray<DelegatedWorkPullRequest> {
  return Option.getOrElse(decodeLinks(links), () => []).flatMap(
    ({ source, snapshot, url, number }) =>
      snapshot === null || source === "stack" || source === "stack-dismissed"
        ? []
        : [
            {
              url,
              number,
              state: snapshot.state,
              ...(snapshot.checksState == null ? {} : { checksState: snapshot.checksState }),
              syncedAt: snapshot.syncedAt,
            },
          ],
  );
}

function taskUsage(turns: ReadonlyArray<TurnRow>, ended: boolean): DelegatedWorkTask["usage"] {
  if (turns.every((turn) => turn.inputTokens === null && turn.outputTokens === null)) {
    return undefined;
  }
  return {
    inputTokens: turns.reduce((sum, turn) => sum + (turn.inputTokens ?? 0), 0),
    outputTokens: turns.reduce((sum, turn) => sum + (turn.outputTokens ?? 0), 0),
    complete: ended && turns.every((turn) => turn.usageStatus === "complete"),
  };
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const readTasks = (since: string, until: string) =>
    // The index holds the start time, so tasks outside the window cost no payload read. Payloads
    // carry prompts and results, so they are parsed only for the tasks the limit keeps.
    sql<TaskRow>`
      WITH recent AS MATERIALIZED (
        SELECT rowid AS task_rowid
        FROM orchestration_v2_projection_subagents
          INDEXED BY orchestration_v2_projection_subagents_thread_idx
        WHERE started_at >= ${since} AND started_at < ${until}
      ), picked AS MATERIALIZED (
        SELECT recent.task_rowid, parent.project_id
        FROM recent
        CROSS JOIN orchestration_v2_projection_subagents AS task ON task.rowid = recent.task_rowid
        JOIN orchestration_v2_projection_threads AS parent ON parent.thread_id = task.thread_id
        WHERE task.origin = 'app_owned' AND parent.deleted_at IS NULL
        ORDER BY task.started_at DESC, task.subagent_id DESC
        LIMIT ${DELEGATED_WORK_MAX_TASKS + 1}
      )
      SELECT
        task.subagent_id AS "taskId",
        task.thread_id AS "parentThreadId",
        child.thread_id AS "childThreadId",
        picked.project_id AS "projectId",
        task.status,
        task.started_at AS "startedAt",
        task.completed_at AS "completedAt",
        json_extract(task.payload_json, '$.role') AS role,
        json_extract(task.payload_json, '$.driver') AS driver,
        json_extract(task.payload_json, '$.model') AS "requestedModel",
        json_extract(task.payload_json, '$.executedModel') AS "remoteExecutedModel",
        json_extract(task.payload_json, '$.remoteChild.environmentId') AS "remoteEnvironmentId",
        json_extract(task.payload_json, '$.remoteChild.threadId') AS "remoteThreadId",
        json_extract(task.payload_json, '$.feedback') AS feedback,
        CASE WHEN json_valid(child.payload_json)
          THEN json_extract(child.payload_json, '$.forkedFrom.nodeId') END AS "originalTaskId",
        CASE WHEN json_valid(child.payload_json) AND NOT EXISTS (
          SELECT 1 FROM orchestration_v2_projection_subagents AS later
          WHERE later.child_thread_id = task.child_thread_id
            AND later.origin = 'app_owned'
            AND (later.started_at, later.subagent_id) > (task.started_at, task.subagent_id)
        ) THEN json_extract(child.payload_json, '$.pullRequests') END AS "pullRequests"
      FROM picked
      CROSS JOIN orchestration_v2_projection_subagents AS task ON task.rowid = picked.task_rowid
      LEFT JOIN orchestration_v2_projection_threads AS child
        ON child.thread_id = task.child_thread_id AND child.deleted_at IS NULL
      WHERE json_valid(task.payload_json)
      ORDER BY task.started_at DESC, task.subagent_id DESC
    `.pipe(NodeSqliteClient.readOnly);

  // Turns of a provider's own subagents belong to no attempt, so this reads the task's agent only.
  const readTurns = (childThreadIds: string) =>
    sql<TurnRow>`
      SELECT
        run.thread_id AS "threadId",
        json_extract(run.payload_json, '$.delegatedTaskId') AS "taskId",
        json_extract(run.payload_json, '$.requestedAt') AS "requestedAt",
        json_extract(turn.payload_json, '$.model') AS model,
        json_extract(turn.payload_json, '$.turnTokenUsage.usageStatus') AS "usageStatus",
        json_extract(turn.payload_json, '$.turnTokenUsage.inputTokens') AS "inputTokens",
        json_extract(turn.payload_json, '$.turnTokenUsage.outputTokens') AS "outputTokens"
      FROM json_each(${childThreadIds}) AS child
      CROSS JOIN orchestration_v2_projection_runs AS run ON run.thread_id = child.value
      JOIN orchestration_v2_projection_run_attempts AS attempt ON attempt.run_id = run.run_id
      JOIN orchestration_v2_projection_provider_turns AS turn
        ON turn.run_attempt_id = attempt.attempt_id
      WHERE json_valid(run.payload_json) AND json_valid(turn.payload_json)
      ORDER BY run.thread_id, run.ordinal, attempt.attempt_ordinal, turn.ordinal
    `.pipe(NodeSqliteClient.readOnly);

  const read = Effect.fn("DelegatedWorkQuery.read")(
    function* (input: DelegatedWorkInput) {
      const found = yield* readTasks(
        DateTime.formatIso(DateTime.makeUnsafe(input.since)),
        DateTime.formatIso(DateTime.makeUnsafe(input.until)),
      );
      const rows = found.slice(0, DELEGATED_WORK_MAX_TASKS);
      const turns = yield* readTurns(
        yield* encodeIds([...new Set(rows.flatMap((row) => row.childThreadId ?? []))]),
      );
      const originals = new Map(
        rows.flatMap((row) =>
          row.taskId === row.originalTaskId ? [[row.childThreadId, row]] : [],
        ),
      );
      const turnsByTask = new Map<string, Array<TurnRow>>();
      for (const turn of turns) {
        const original = originals.get(turn.threadId);
        // Only follow-ups name their task. An unnamed run after the original ended, such as a
        // compaction, belongs to no task.
        const taskId =
          turn.taskId ??
          (original !== undefined &&
          (original.completedAt === null || turn.requestedAt <= original.completedAt)
            ? original.taskId
            : undefined);
        if (taskId === undefined) continue;
        const known = turnsByTask.get(taskId);
        if (known === undefined) turnsByTask.set(taskId, [turn]);
        else known.push(turn);
      }
      return yield* decodeDelegatedWork({
        truncated: found.length > rows.length,
        tasks: rows.map((row) => {
          const ended = ENDED.has(row.status);
          const taskTurns = turnsByTask.get(row.taskId) ?? [];
          const usage = taskUsage(taskTurns, ended);
          const feedback = Option.getOrUndefined(decodeFeedback(row.feedback));
          return {
            taskId: row.taskId,
            parentThreadId: row.parentThreadId,
            childThreadId: row.childThreadId,
            ...(row.remoteEnvironmentId === null || row.remoteThreadId === null
              ? {}
              : {
                  remoteChild: {
                    environmentId: row.remoteEnvironmentId,
                    threadId: row.remoteThreadId,
                  },
                }),
            projectId: row.projectId,
            ...(row.role === null ? {} : { role: row.role }),
            followUp: row.originalTaskId !== null && row.originalTaskId !== row.taskId,
            driver: row.driver,
            requestedModel: row.requestedModel,
            executedModels: [
              ...new Set(
                [row.remoteExecutedModel, ...taskTurns.map((turn) => turn.model)].filter(
                  (model) => model !== null,
                ),
              ),
            ],
            status: ended ? row.status : "unfinished",
            startedAt: row.startedAt,
            completedAt: row.completedAt,
            ...(usage === undefined ? {} : { usage }),
            pullRequests: taskPullRequests(row.pullRequests),
            ...(feedback === undefined ? {} : { feedback }),
          };
        }),
      });
    },
    Effect.mapError((cause) => new DelegatedWorkReadError({ cause })),
  );

  return DelegatedWorkQuery.of({ read });
});

export const layer = Layer.effect(DelegatedWorkQuery, make);
