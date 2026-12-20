import { UsageProjectShare, type ProjectId, type ProviderInstanceId } from "@t3tools/contracts";
import type { UsageRecord } from "@t3tools/provider-core/server/usage";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const validProject = Schema.is(UsageProjectShare.fields.projectId);

export function usageNativeId(record: UsageRecord, filePath: string): string {
  if (record.copiedIntoSession) return "";
  // Pi resumes by the exact session file, not the session header ID or its directory.
  return record.provider === "pi" ? filePath : record.sessionId;
}

interface Owner {
  readonly driver: string;
  readonly instanceId: ProviderInstanceId;
  readonly nativeId: string;
  readonly projectId: ProjectId | null;
}

// Only use strong native refs from the instances that read this source. A deleted or
// conflicting owner must not turn another candidate into a unique match.
export const resolveUsageProjects = Effect.fn("UsageService.resolveUsageProjects")(function* (
  nativeIds: ReadonlySet<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const owners = new Map<string, Owner[]>();
  if (nativeIds.size > 0) {
    const rows = yield* sql<Owner>`
      SELECT pt.driver, pt.provider_instance_id AS instanceId,
             json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') AS nativeId,
             p.project_id AS projectId
      FROM orchestration_v2_projection_provider_threads pt
      LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id = pt.thread_id AND t.deleted_at IS NULL
      LEFT JOIN projection_projects p ON p.project_id = t.project_id AND p.deleted_at IS NULL
      WHERE json_extract(pt.payload_json, '$.nativeThreadRef.nativeId') IN (
        SELECT value FROM json_each(${encodeIds([...nativeIds])})
      )
      AND json_extract(pt.payload_json, '$.nativeThreadRef.strength') = 'strong'
      AND json_extract(pt.payload_json, '$.nativeThreadRef.driver') = pt.driver
    `.pipe(NodeSqliteClient.readOnly);
    for (const row of rows) {
      const matches = owners.get(row.nativeId);
      if (matches === undefined) owners.set(row.nativeId, [row]);
      else matches.push(row);
    }
  }

  return (
    driver: string,
    instanceIds: ReadonlySet<ProviderInstanceId>,
    nativeId: string,
  ): ProjectId | null => {
    const matches = owners.get(nativeId);
    if (matches === undefined) return null;
    let projectId: ProjectId | undefined;
    for (const match of matches) {
      if (match.driver !== driver || !instanceIds.has(match.instanceId)) continue;
      if (match.projectId === null || !validProject(match.projectId)) return null;
      if (projectId !== undefined && projectId !== match.projectId) return null;
      projectId = match.projectId;
    }
    return projectId ?? null;
  };
});
