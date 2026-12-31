import {
  TeamJob,
  teamLocationKey,
  type BotError,
  type TeamRequest,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import type { BotStore } from "./BotStore.ts";
import { teamWorkspace } from "./TeamAuthority.ts";

const decode = Schema.decodeEffect(Schema.fromJsonString(TeamJob));
type Destination = Pick<
  OrchestrationV2AppThread,
  | "id"
  | "projectId"
  | "lineage"
  | "worktreePath"
  | "bot"
  | "botAssignment"
  | "archivedAt"
  | "deletedAt"
>;

export const make = Effect.fn("TeamQuotes.make")(function* (
  homes: BotStore["homes"],
  roster: (
    request: TeamRequest,
    thread: Destination | null,
  ) => Effect.Effect<{ members: readonly { id: string; name: string }[] }, BotError>,
) {
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectStoreV2;
  return Effect.fn("TeamQuotes.read")(
    function* (thread: Destination, since?: string) {
      const { bot } = thread;
      if (
        !bot ||
        bot.leadId ||
        thread.botAssignment ||
        thread.lineage.sideChat ||
        thread.archivedAt ||
        thread.deletedAt
      )
        return [];
      const location = teamLocationKey({ leadId: bot.id, threadId: bot.home ? null : thread.id });
      const rows = yield* sql<{ payload: string }>`SELECT payload FROM (
      SELECT payload FROM team_requests WHERE location=${location} ORDER BY sequence DESC LIMIT 6
    ) WHERE json_array_length(payload,'$.excerpts')>0`;
      if (!rows.length || (bot.home && (yield* homes()).get(bot.id) !== thread.id)) return [];
      const quotes = yield* Effect.forEach(rows, (row) =>
        Effect.gen(function* () {
          const job = yield* decode(row.payload);
          const { request } = job;
          if (request.lead.id !== bot.id || request.threadId !== (bot.home ? null : thread.id))
            return [];
          const current = yield* roster(request, bot.home ? null : thread);
          const project = request.projectId
            ? Option.getOrNull(yield* projects.get(request.projectId))
            : null;
          if (request.projectId && (!project || project.deletedAt || project.archivedAt)) return [];
          const workspace = yield* teamWorkspace(
            project?.workspaceRoot,
            bot.home ? null : thread.worktreePath,
          );
          if (workspace !== job.plan.workspace) return [];
          return (job.excerpts ?? []).flatMap((item) => {
            const member = current.members.find((m) => m.id === item.memberId);
            return member && (!since || item.sharedAt >= since)
              ? [
                  {
                    from: member.name,
                    edited: item.edited,
                    quote: item.text,
                    sharedAt: item.sharedAt,
                  },
                ]
              : [];
          });
        }).pipe(Effect.orElseSucceed(() => [])),
      );
      return quotes
        .flat()
        .sort((a, b) => a.sharedAt.localeCompare(b.sharedAt))
        .slice(-4);
    },
    Effect.orElseSucceed(() => []),
  );
});
