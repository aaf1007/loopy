import {
  type ModelSelection,
  type OrchestrationV2ConversationMessage,
  resolveProjectProviderInstanceEnabled,
  type StudioRunError,
  studioStepModel,
  studioWorkflowName,
  type StudioInspectInput,
  type StudioRunView,
  type StudioStartInput,
  type StudioRunRef,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as ProjectService from "./ProjectService.ts";
import * as StudioStorage from "./StudioStorage.ts";
import {
  encodeSnapshot,
  readStudioSnapshot,
  resolveStudioGraph,
  unavailable,
  unavailableStepModel,
} from "./StudioSnapshot.ts";

type Permissions = {
  canReadFiles: boolean;
  chat?: {
    model?: ModelSelection;
    freshContext?: boolean;
    prepareThread?: () => Effect.Effect<void, StudioRunError>;
    accept: () => Effect.Effect<
      Pick<OrchestrationV2ConversationMessage, "attachments" | "context">,
      StudioRunError
    >;
  };
};
export class StudioRuns extends Context.Service<
  StudioRuns,
  {
    readonly start: (
      input: StudioStartInput,
      permissions: Permissions,
    ) => Effect.Effect<{ readonly runId: string }, StudioRunError>;
    readonly inspect: (
      input: typeof StudioInspectInput.Type,
    ) => Effect.Effect<StudioRunView, StudioRunError>;
  }
>()("t3/project/StudioRuns") {}

// RPC sessions each have a layer. A thread must not start two graphs in the gap before the engine writes its row.
const starts = Semaphore.makeUnsafe(1);
const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const storage = yield* StudioStorage.StudioStorage;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const files = yield* WorkspaceFileSystem.WorkspaceFileSystem;
  const engine = yield* Workflows.Workflows;

  const inspect = Effect.fn("StudioRuns.inspect")(
    function* ({ projectId, runId }: typeof StudioInspectInput.Type) {
      const [row] = yield* sql<{ snapshot_id: string }>`
      SELECT s.snapshot_id FROM studio_run_inputs s JOIN workflow_runs r ON r.idempotency_key=s.snapshot_id
      JOIN projection_projects p ON p.project_id=s.project_id AND p.deleted_at IS NULL
      WHERE r.workflow=${studioWorkflowName} AND r.run_id=${runId} AND s.project_id=${projectId}
    `;
      if (!row) return yield* unavailable("This Studio run is unavailable.");
      const { documents, request } = yield* readStudioSnapshot(sql, row.snapshot_id);
      return { documents, request };
    },
    Effect.mapError(() => unavailable("This Studio run is unavailable.")),
  );

  const prepare = Effect.fn("StudioRuns.prepare")(function* (
    input: StudioStartInput,
    permissions: Permissions,
  ) {
    const { projectId, threadId } = input;
    const project = yield* projects.getById(projectId);
    if (Option.isNone(project)) return yield* unavailable("Project unavailable.");
    const config = yield* settings.getSettings;
    if (!config.workflowsEnabled) return yield* unavailable(Workflows.OFF);
    const defaults = resolveProjectSettings(config, projectId, project.value).settings;
    const graph = yield* resolveStudioGraph(input, {
      get: (id) =>
        storage
          .get({ id, projectId })
          .pipe(Effect.mapError(() => unavailable("Unable to read the saved workflow."))),
      read: Effect.fn("StudioRuns.readGuidance")(function* (path: string) {
        if (!permissions.canReadFiles)
          return yield* unavailable("Reading linked guidance requires file access.");
        const file = yield* files
          .readFile({ cwd: project.value.workspaceRoot, relativePath: path, forEdit: true })
          .pipe(Effect.mapError(() => unavailable("Unable to read linked guidance · " + path)));
        if (file.truncated || file.exists === false)
          return yield* unavailable("Incomplete linked guidance · " + path);
        return file.contents;
      }),
    });
    const registered = yield* providers.getProviders;
    // The same check a thread makes when it starts, plus a provider removed since the step was saved.
    const missing = unavailableStepModel(
      graph.documents,
      ({ instanceId }) =>
        resolveProjectProviderInstanceEnabled(config, projectId, instanceId) &&
        registered.some((provider) => provider.instanceId === instanceId),
    );
    if (missing) return yield* unavailable(missing);
    if (permissions.chat?.prepareThread) yield* permissions.chat.prepareThread();
    const source = threadId ? yield* threads.getThreadShell(threadId) : null;
    if (
      threadId &&
      (!source ||
        source.projectId !== projectId ||
        source.deletedAt !== null ||
        source.archivedAt !== null)
    )
      return yield* unavailable("The conversation is unavailable in this project.");
    if (source?.activeRunId)
      return yield* unavailable("Wait for the active turn to finish before starting a workflow.");
    const needsAgent = graph.documents.some((doc) =>
      doc.graph.nodes.some(
        (node) =>
          (node.kind === "agent" && !studioStepModel(node)) ||
          (node.kind === "validation" && !node.settings) ||
          (node.kind === "process" && !node.settings) ||
          (node.kind === "hook" &&
            !(node.settings?.kind === "hook" && node.settings.action === "note")),
      ),
    );
    const model =
      permissions.chat?.model ??
      source?.modelSelection ??
      (needsAgent
        ? resolveNewThreadModelSelection({
            defaultSelection: defaults.defaultModelSelection,
            fallbackSelection: defaults.fallbackModelSelection,
            providers: registered,
            settings: defaults,
            projectId,
            now: yield* Clock.currentTimeMillis,
          }).selection
        : undefined);
    if (needsAgent && !model)
      return yield* unavailable("Choose an available model in this project before starting.");
    return {
      ...graph,
      launch: {
        ...(model ? { model } : {}),
        runtimeMode: source?.runtimeMode ?? defaults.defaultRuntimeMode,
        interactionMode: source?.interactionMode ?? "default",
        ...(source?.worktreePath ? { worktreePath: source.worktreePath } : {}),
      },
    };
  });
  const start = Effect.fn("StudioRuns.start")(
    function* (input: StudioStartInput, permissions: Permissions) {
      const { projectId, id, revision, requestId, threadId } = input;
      if (requestId.startsWith("chat_") !== !!permissions.chat)
        return yield* unavailable("Invalid workflow request identifier.");
      const ref: StudioRunRef = {
        snapshotId: requestId,
        projectId,
        workflowId: id,
        revision,
        ...(threadId ? { threadId } : {}),
      };
      const existing = Effect.gen(function* () {
        const [row] = yield* sql<{
          project_id: string;
          workflow_id: string;
          thread_id: string | null;
          revision: number;
        }>`
        SELECT project_id,workflow_id,revision,thread_id FROM studio_run_inputs WHERE snapshot_id=${requestId}
      `;
        if (!row) return false;
        if (
          row.project_id !== projectId ||
          row.workflow_id !== id ||
          row.revision !== revision ||
          row.thread_id !== (threadId ?? null) ||
          (yield* readStudioSnapshot(sql, requestId)).request !== input.request
        )
          return yield* unavailable("Start request already used.");
        return true;
      });
      const prepared = (yield* existing) ? undefined : yield* prepare(input, permissions);
      return yield* starts.withPermits(1)(
        Effect.gen(function* () {
          if (prepared && !(yield* existing)) {
            if (threadId) {
              const [active] = yield* sql`
            SELECT 1 FROM studio_run_inputs s JOIN workflow_runs r ON r.idempotency_key=s.snapshot_id
            WHERE s.project_id=${projectId} AND s.thread_id=${threadId}
              AND r.workflow=${studioWorkflowName} AND r.ended_at IS NULL LIMIT 1
          `;
              if (active)
                return yield* unavailable(
                  "Finish or cancel the current workflow in this conversation first.",
                );
            }
            const chat = permissions.chat;
            const snapshot = yield* encodeSnapshot(
              chat
                ? {
                    ...prepared,
                    launch: {
                      ...prepared.launch,
                      chat: { ...(yield* chat.accept()), freshContext: chat.freshContext },
                    },
                  }
                : prepared,
            );
            yield* sql`INSERT INTO studio_run_inputs(snapshot_id,project_id,workflow_id,revision,thread_id,snapshot_json)
          VALUES(${requestId},${projectId},${id},${revision},${threadId ?? null},${snapshot})`;
          }
          return yield* engine
            .start(studioWorkflowName, ref, { idempotencyKey: requestId, studio: true })
            .pipe(Effect.mapError((error) => unavailable(error.message)));
        }),
      );
    },
    Effect.mapError((error) =>
      error._tag === "StudioRunError" ? error : unavailable("Could not start this workflow."),
    ),
  );
  return StudioRuns.of({ start, inspect });
});
export const layer = Layer.effect(StudioRuns, make).pipe(Layer.provideMerge(StudioStorage.layer));
