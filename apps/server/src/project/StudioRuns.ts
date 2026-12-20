import {
  type LinkedWorkflowProject,
  type ModelSelection,
  type OrchestrationV2ConversationMessage,
  resolveProjectProviderInstanceEnabled,
  type StudioAutomation,
  type StudioRunError,
  type StudioRunTrigger,
  studioStepModel,
  studioWorkflowName,
  type StudioInspectInput,
  type StudioRunView,
  type StudioStartInput,
  type StudioRunRef,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { modelSelectionsEqual } from "@t3tools/shared/model";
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
import { batchModelAvailable } from "../workflows/WorkflowBatchTargets.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as ProjectService from "./ProjectService.ts";
import * as StudioStorage from "./StudioStorage.ts";
import {
  encodeSnapshot,
  readStudioSnapshot,
  resolveStudioGraph,
  unavailable,
  unavailableStepModel,
  type StudioSnapshot,
} from "./StudioSnapshot.ts";

type Automation = {
  entry: StudioAutomation["type"];
  /** Null while activating, which only checks that it can run and picks its model. */
  trigger: StudioRunTrigger | null;
  /** Chosen when it was activated. A run never falls back to another. */
  model?: ModelSelection | undefined;
  /** Every workflow the run included when it was activated, at its revision then. */
  pinned?: string;
};
type BatchDestination = {
  project: LinkedWorkflowProject;
  linked: boolean;
};
type Permissions = {
  canReadFiles: boolean;
  automation?: Automation;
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
    readonly prepareBatchTarget: (
      input: StudioStartInput,
      permissions: Pick<Permissions, "canReadFiles">,
      target: BatchDestination,
    ) => Effect.Effect<StudioSnapshot, StudioRunError>;
    readonly inspect: (
      input: typeof StudioInspectInput.Type,
    ) => Effect.Effect<StudioRunView, StudioRunError>;
    /** What `start` would refuse, without starting: the model it would run with, and its parts. */
    readonly check: (
      input: StudioStartInput,
      permissions: Permissions,
    ) => Effect.Effect<
      { readonly model: ModelSelection | undefined; readonly pinned: string },
      StudioRunError
    >;
  }
>()("t3/project/StudioRuns") {}

// RPC sessions each have a layer. A thread must not start two graphs in the gap before the engine writes its row.
export const withStudioStartLock = Semaphore.makeUnsafe(1).withPermits(1);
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
      if (!row) return yield* unavailable("This workflow run is unavailable.");
      const { documents, request } = yield* readStudioSnapshot(sql, row.snapshot_id);
      return { documents, request };
    },
    Effect.mapError(() => unavailable("This workflow run is unavailable.")),
  );

  const prepare = Effect.fn("StudioRuns.prepare")(function* (
    input: StudioStartInput,
    permissions: Permissions & { target?: BatchDestination },
  ) {
    const { projectId, threadId } = input;
    const project = permissions.target
      ? Option.some(permissions.target.project)
      : yield* projects.getById(projectId);
    if (Option.isNone(project)) return yield* unavailable("Project unavailable.");
    const config = yield* settings.getSettings;
    if (!config.workflowsEnabled) return yield* unavailable(Workflows.OFF);
    const destinationId = project.value.id;
    const automation = permissions.automation;
    const graph = yield* resolveStudioGraph(
      input,
      {
        get: (id) =>
          storage
            .get({ id, projectId })
            .pipe(Effect.mapError(() => unavailable("Unable to read the saved workflow."))),
        read: Effect.fn("StudioRuns.readGuidance")(function* (path: string) {
          if (permissions.target?.linked)
            return yield* unavailable("Linked projects cannot read workflow guidance files.");
          if (!permissions.canReadFiles)
            return yield* unavailable("Reading linked guidance requires file access.");
          const file = yield* files
            .readFile({ cwd: project.value.workspaceRoot, relativePath: path, forEdit: true })
            .pipe(Effect.mapError(() => unavailable("Unable to read linked guidance · " + path)));
          if (file.truncated || file.exists === false)
            return yield* unavailable("Incomplete linked guidance · " + path);
          return file.contents;
        }),
      },
      automation?.entry,
    );
    const pinned = graph.documents.map((doc) => doc.id + "@" + doc.revision).join(",");
    if (automation?.pinned !== undefined && automation.pinned !== pinned)
      return yield* unavailable("A linked workflow changed. Activate this automation again.");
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
    if (permissions.target?.linked) {
      // Continuing a thread through the peer API cannot switch its model between steps.
      const pinnedSteps = graph.documents.flatMap((doc) =>
        doc.graph.nodes.map(studioStepModel).filter((model) => model != null),
      );
      const needsModel = needsAgent || pinnedSteps.length > 0;
      const model = needsModel ? project.value.defaultModelSelection : null;
      if (needsModel && !model)
        return yield* unavailable("Choose an available model in the linked project first.");
      if (model && pinnedSteps.some((step) => !modelSelectionsEqual(step, model)))
        return yield* unavailable("Linked agent steps must use the project's default model.");
      return {
        ...graph,
        pinned,
        launch: {
          ...(model ? { model } : {}),
          runtimeMode: "approval-required" as const,
          interactionMode: "default" as const,
        },
      };
    }
    const defaults = resolveProjectSettings(config, destinationId, project.value).settings;
    const registered = yield* providers.getProviders;
    // The same check a thread makes when it starts, plus a provider removed since the step was saved.
    const usable = (model: ModelSelection) =>
      permissions.target
        ? batchModelAvailable(config, project.value, registered, model)
        : resolveProjectProviderInstanceEnabled(config, destinationId, model.instanceId) &&
          registered.some((provider) => provider.instanceId === model.instanceId);
    const missing = unavailableStepModel(graph.documents, usable);
    if (missing) return yield* unavailable(missing);
    if (automation?.trigger && automation.model && !usable(automation.model))
      return yield* unavailable(
        automation.model.model + " is unavailable. Enable its provider or activate again.",
      );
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
    const model = automation?.trigger
      ? automation.model
      : (permissions.chat?.model ??
        source?.modelSelection ??
        (needsAgent
          ? resolveNewThreadModelSelection({
              defaultSelection: defaults.defaultModelSelection,
              fallbackSelection: defaults.fallbackModelSelection,
              providers: registered,
              settings: defaults,
              projectId: destinationId,
              now: yield* Clock.currentTimeMillis,
            }).selection
          : undefined));
    if (needsAgent && (!model || (permissions.target && !usable(model))))
      return yield* unavailable("Choose an available model in this project before starting.");
    return {
      ...graph,
      pinned,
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
      const trigger = permissions.automation?.trigger;
      // Prefixes keep each source's keys its own, so no client can claim a future delivery.
      if (
        requestId.startsWith("batch_") ||
        requestId.startsWith("chat_") !== !!permissions.chat ||
        requestId.startsWith("auto_") !== !!trigger
      )
        return yield* unavailable("Invalid workflow request identifier.");
      const ref: StudioRunRef = {
        snapshotId: requestId,
        projectId,
        workflowId: id,
        revision,
        ...(threadId ? { threadId } : {}),
        ...(trigger ? { trigger } : {}),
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
      return yield* withStudioStartLock(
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
            const { pinned: _pinned, ...ready } = prepared;
            const snapshot = yield* encodeSnapshot(
              chat
                ? {
                    ...ready,
                    launch: {
                      ...ready.launch,
                      chat: { ...(yield* chat.accept()), freshContext: chat.freshContext },
                    },
                  }
                : ready,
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
  const check = Effect.fn("StudioRuns.check")(
    function* (input: StudioStartInput, permissions: Permissions) {
      const prepared = yield* prepare(input, permissions);
      return { model: prepared.launch.model, pinned: prepared.pinned };
    },
    Effect.mapError((error) =>
      error._tag === "StudioRunError" ? error : unavailable("Could not check this workflow."),
    ),
  );
  const prepareBatchTarget: StudioRuns["Service"]["prepareBatchTarget"] = Effect.fn(
    "StudioRuns.prepareBatchTarget",
  )(
    function* (input, permissions, target) {
      const { pinned: _pinned, ...snapshot } = yield* prepare(input, { ...permissions, target });
      return snapshot;
    },
    Effect.mapError((error) =>
      error._tag === "StudioRunError" ? error : unavailable("Could not check this project."),
    ),
  );
  return StudioRuns.of({ start, inspect, check, prepareBatchTarget });
});
export const layer = Layer.effect(StudioRuns, make).pipe(Layer.provideMerge(StudioStorage.layer));
