import {
  EnvironmentHttpApi,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
  type LinkedWorkflowProject,
  type ModelSelection,
  type Project,
  type ProjectId,
  type ServerProvider,
  type ServerSettings,
  type StudioRunError,
  type WorkflowBatchTarget,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiClient from "effect/http-api/HttpApiClient";

import type * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { unavailable } from "../project/StudioSnapshot.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Settings from "../serverSettings.ts";
import { isProjectPath } from "./WorkflowAgents.ts";

export class WorkflowBatchTargets extends Context.Service<
  WorkflowBatchTargets,
  {
    readonly local: (projectId: ProjectId) => Effect.Effect<Project, StudioRunError>;
    readonly checkLink: (
      caller: Pick<EnvironmentAuth.McpClientSession, "peerLink" | "access">,
      target: WorkflowBatchTarget,
    ) => Effect.Effect<LinkedWorkflowProject, StudioRunError>;
  }
>()("t3/workflows/WorkflowBatchTargets") {}

export function batchModelAvailable(
  settings: ServerSettings,
  project: Pick<Project, "id" | "workspaceRoot">,
  providers: readonly ServerProvider[],
  model: ModelSelection,
) {
  if (!resolveProjectProviderInstanceEnabled(settings, project.id, model.instanceId)) return false;
  const provider = providers.find((item) => item.instanceId === model.instanceId);
  if (
    !provider ||
    !isProviderAvailable(provider) ||
    !provider.installed ||
    provider.status === "error" ||
    provider.status === "disabled" ||
    provider.auth.status === "unauthenticated"
  )
    return false;
  const models =
    provider.workspaceSnapshots?.find((item) => item.cwd === project.workspaceRoot)?.models ??
    provider.models;
  return (
    models.length === 0 ||
    models.some(
      (item) =>
        item.slug === model.model ||
        item.aliases?.some((alias) => alias.toLowerCase() === model.model.toLowerCase()),
    )
  );
}

export const layer = Layer.effect(
  WorkflowBatchTargets,
  Effect.gen(function* () {
    const projects = yield* ProjectService.ProjectService;
    const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
    const files = yield* FileSystem.FileSystem;
    const environment = yield* ServerEnvironment.ServerEnvironment;
    const settings = yield* Settings.ServerSettingsService;
    const providers = yield* ProviderRegistry.ProviderRegistry;

    const local: WorkflowBatchTargets["Service"]["local"] = Effect.fn("WorkflowBatchTargets.local")(
      function* (projectId) {
        // Workflow agents interpret paths as a request to find or register a project.
        if (isProjectPath(projectId)) return yield* unavailable("Choose a registered project.");
        const project = yield* projects.getById(projectId);
        if (
          Option.isNone(project) ||
          project.value.deletedAt ||
          project.value.archivedAt ||
          (yield* folders.isScratchProject(projectId))
        )
          return yield* unavailable("Project unavailable.");
        const exists = yield* files.stat(project.value.workspaceRoot).pipe(
          Effect.map((entry) => entry.type === "Directory"),
          Effect.orElseSucceed(() => false),
        );
        if (!exists) return yield* unavailable("Project folder unavailable.");
        return project.value;
      },
      Effect.mapError((error) =>
        error._tag === "StudioRunError" ? error : unavailable("Project unavailable."),
      ),
    );

    const checkLink: WorkflowBatchTargets["Service"]["checkLink"] = Effect.fn(
      "WorkflowBatchTargets.checkLink",
    )(
      function* (caller, target) {
        if (
          !caller.peerLink ||
          caller.access === "read-only" ||
          target.environmentId !== (yield* environment.getEnvironmentId)
        )
          return yield* unavailable("This link cannot run agents here.");
        const config = yield* settings.getSettings;
        if (!config.linkedEnvironmentsEnabled || !config.workflowsEnabled)
          return yield* unavailable(
            "Linked environments and Workflows must be enabled on both servers.",
          );
        const project = yield* local(target.projectId);
        if (project.workspaceRoot !== target.workspaceRoot)
          return yield* unavailable("The linked project moved.");
        const defaults = resolveProjectSettings(config, project.id, project).settings;
        const registered = yield* providers.getProviders;
        const { selection } = resolveNewThreadModelSelection({
          defaultSelection: defaults.defaultModelSelection,
          fallbackSelection: defaults.fallbackModelSelection,
          providers: registered,
          settings: defaults,
          projectId: project.id,
          now: yield* Clock.currentTimeMillis,
        });
        return {
          id: project.id,
          title: project.title,
          workspaceRoot: project.workspaceRoot,
          defaultModelSelection:
            selection && batchModelAvailable(config, project, registered, selection)
              ? selection
              : null,
        };
      },
      Effect.mapError((error) =>
        error._tag === "StudioRunError" ? error : unavailable("Linked project unavailable."),
      ),
    );
    return WorkflowBatchTargets.of({ local, checkLink });
  }),
);

const PeerApi = HttpApi.make(EnvironmentHttpApi.identifier)
  .add(EnvironmentHttpApi.groups.peerLink)
  .annotateMerge(EnvironmentHttpApi.annotations);

export const readLinkedProject = Effect.fn("WorkflowBatchTargets.readLinkedProject")(
  function* (
    links: PeerLinks.PeerLinks["Service"],
    http: HttpClient.HttpClient,
    target: WorkflowBatchTarget,
  ) {
    if (!(yield* links.enabled)) return yield* unavailable("Linked environments are off.");
    const peer = yield* links.resolve(target.environmentId);
    if (peer.link.access === "read-only")
      return yield* unavailable("No permission to run agents on this link.");
    if (!peer.capabilities.workflowBatches)
      return yield* unavailable("Update the linked server to run batches.");
    const client = yield* HttpApiClient.make(PeerApi, { baseUrl: peer.url }).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
    );
    const project = yield* client.peerLink
      .workflowTarget({
        headers: { authorization: `Bearer ${peer.token}` },
        payload: target,
      })
      .pipe(Effect.timeout(PeerLinks.probeTimeout(peer.url)));
    return { project, host: peer.link.label };
  },
  Effect.mapError((error) =>
    error._tag === "StudioRunError" ? error : unavailable("Could not access the linked project."),
  ),
);
