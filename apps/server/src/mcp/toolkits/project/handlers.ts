import {
  CommandId,
  MessageId,
  ThreadId,
  OrchestratorMcpFailure,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  ProjectId,
  type TaskFolderError,
  type Project as ProjectRecord,
  type ServerProvider,
  type RunId,
} from "@t3tools/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as AgentSettingsChanges from "../../../agentSettings/AgentSettingsChanges.ts";
import {
  homeLaunchRequestId,
  OrchestratorRuntimeModeAboveCeilingError,
} from "../../../orchestration-v2/Orchestrator.ts";
import { outputRequestProblem } from "../../../orchestration-v2/runOutput.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../../../orchestration-v2/ThreadMessageIntake.ts";
import { homeCardCommandId, homeWorkerId, projectReviewKey } from "../../../bots/HomeHandoff.ts";
import { BotService } from "../../../bots/BotService.ts";
import { sameProjectFolders } from "../../../workspace/WorkspaceFolders.ts";
import * as Claims from "../../../orchestration-v2/AttachmentClaims.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as ProjectCloneTracker from "../../../project/ProjectCloneTracker.ts";
import { readProjectFileString } from "../../../project/projectFileRead.ts";
import { mutateProjectWithClone } from "../../../project/ProjectMutation.ts";
import * as ManagedProjectFolders from "../../../project/ManagedProjectFolders.ts";
import * as Repositories from "../../../sourceControl/SourceControlRepositoryService.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as DateTime from "effect/DateTime";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import {
  resolveProjectFileBackedSetting,
  resolveProjectSettings,
} from "@t3tools/shared/projectSettings";
import { resolveProjectScripts } from "@t3tools/shared/projectScripts";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { resolveRuntimeMode } from "../../delegatedTaskModes.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as OrchestrationMcp from "../../OrchestratorMcpService.ts";
import {
  dispatchFailure,
  newCommandId,
  readCaller,
  resolveProjectId,
  unavailable,
} from "../../threadAccess.ts";
import { ProjectToolkit } from "./tools.ts";

const isAboveCeilingError = Schema.is(OrchestratorRuntimeModeAboveCeilingError);

function projectFailure(error: Project.ProjectServiceError) {
  if (error._tag === "ProjectOperationError") return unavailable();
  const message =
    error._tag === "ProjectInvalidError"
      ? error.detail
      : error._tag === "ProjectNotFoundError"
        ? "The project was not found."
        : error._tag === "ProjectConflictError"
          ? "The workspace is already registered to a project."
          : "The project is not empty; force=true is required to delete it.";
  return new OrchestratorMcpFailure({ code: "invalid_request", message });
}

function worktreeCheckHint(
  error:
    | ThreadLaunch.ThreadLaunchBaseRefError
    | ThreadLaunch.ThreadLaunchBranchExistsError
    | ThreadLaunch.ThreadLaunchBranchConflictError
    | ThreadLaunch.ThreadLaunchNotRepositoryError
    | TaskFolderError,
  strategy: { readonly startFromOrigin?: boolean | undefined },
) {
  if (error._tag === "TaskFolderError")
    return "Pass `repositories` paths from the project's tracked Git folders.";
  if (error._tag === "ThreadLaunchNotRepositoryError")
    return `Use workspaceStrategy: {type: "root"}, or pass the projectId of a Git repository.`;
  if (error._tag === "ThreadLaunchBranchExistsError")
    return "Pass a branch name that does not exist yet, or omit branch to get a generated name.";
  if (error._tag === "ThreadLaunchBranchConflictError") {
    const sibling = error.branch.replaceAll("/", "-");
    return `Use a name that does not nest under or contain an existing branch${
      sibling === error.branch ? "" : `, such as "${sibling}"`
    }.`;
  }
  return `Pass a branch, tag, or commit that exists there${
    strategy.startFromOrigin === true
      ? "; no remote of the project has it either."
      : ", or set startFromOrigin:true if it exists only on a remote."
  }`;
}

/** Require project worktrees so launches cannot target arbitrary host directories. */
const assertProjectWorktree = Effect.fn("mcp.assertProjectWorktree")(function* (
  workspaceRoot: string,
  worktreePath: string,
) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const fileSystem = yield* FileSystem.FileSystem;
  const real = (path: string) => fileSystem.realPath(path).pipe(Effect.orElseSucceed(() => path));
  const worktrees = yield* git.listWorktreePaths(workspaceRoot).pipe(
    Effect.flatMap((paths) => Effect.forEach(paths, real)),
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );
  if (!worktrees.includes(yield* real(worktreePath)))
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        "worktreePath must be one of the project's git worktrees. t3_worktree_list shows them.",
    });
});

/** The composer falls back to the project's project file when no setting picks the mode. */
const projectFileThreadEnvMode = Effect.fn("mcp.projectFileThreadEnvMode")(function* (
  workspaceRoot: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const contents = yield* readProjectFileString(fileSystem, workspaceRoot).pipe(
    Effect.orElseSucceed(() => null),
  );
  return resolveProjectFileBackedSetting(
    "defaultThreadEnvMode",
    null,
    contents === null ? null : parseT3ProjectFile(contents),
  ).value;
});

// Anchored to the fatal line: other diagnostics, such as a dubious-ownership refusal, quote the path.
const NON_REPOSITORY_FATAL =
  /^fatal: (?:not a git repository|gitfile does not point to a valid repository)/im;

/** Branches from the checkout's current branch, as the composer does; a checkout with no commit or a detached HEAD stays shared. */
const defaultWorktreeStrategy = Effect.fn("mcp.defaultWorktreeStrategy")(function* (
  workspaceRoot: string,
): Effect.fn.Return<
  OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined,
  OrchestratorMcpFailure,
  GitVcsDriver.GitVcsDriver
> {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const unreadable = new OrchestratorMcpFailure({
    code: "orchestration_error",
    message:
      "Could not read the project's current branch for the new worktree. No thread was created. Retry, or pass workspaceStrategy.",
  });
  const commit = yield* git
    .execute({
      operation: "mcp.defaultWorktreeStrategy",
      cwd: workspaceRoot,
      // Not peeled: a branch whose tip object is missing still resolves, so only an unborn HEAD exits 1.
      args: ["rev-parse", "--verify", "--quiet", "HEAD"],
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    })
    .pipe(Effect.orElseSucceed(() => null));
  // Only Git saying "no commit yet" (exit 1) or "not a repository" keeps the launch shared.
  if (commit?.exitCode === 1 || (commit !== null && NON_REPOSITORY_FATAL.test(commit.stderr)))
    return undefined;
  if (commit?.exitCode !== 0) return yield* unreadable;
  // symbolic-ref skips the index, so a held index lock cannot drop the launch into the shared checkout.
  const head = yield* git
    .execute({
      operation: "mcp.defaultWorktreeStrategy",
      cwd: workspaceRoot,
      args: ["symbolic-ref", "--quiet", "--short", "HEAD"],
      allowNonZeroExit: true,
      timeoutMs: 5_000,
    })
    .pipe(Effect.orElseSucceed(() => null));
  if (head?.exitCode === 1) return undefined;
  const branch = head?.exitCode === 0 ? head.stdout.trim() : "";
  if (branch.length === 0) return yield* unreadable;
  return { type: "worktree" as const, baseRef: branch };
});

/** A fixed-length id, so a long key fits in the scratch folder name derived from it. */
const launchCommandId = Effect.fn("mcp.launchCommandId")(function* (
  namespace: string,
  key: string | readonly [RunId, object],
) {
  const crypto = yield* Digest.Digest;
  // @effect-diagnostics-next-line globalJsonInEffect:off - a JSON pair keeps the caller apart from the key.
  const bytes = new TextEncoder().encode(JSON.stringify([namespace, key]));
  const digest = yield* crypto.digest(Digest.sha256, bytes).pipe(Effect.mapError(unavailable));
  return CommandId.make(`mcp:launch:${Hex.encode(digest)}`);
});

const access = Effect.gen(function* () {
  yield* readCaller();
  return yield* Project.ProjectService;
});

/** Settings, not the project record, hold the default model and actions that new threads use. */
const withSavedProjectSettings = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService.pipe(
    Effect.flatMap((service) => service.getSettings),
    Effect.mapError(unavailable),
  );
  return (project: ProjectRecord) => {
    const resolved = resolveProjectSettings(settings, project.id, project);
    return {
      ...project,
      defaultModelSelection:
        resolved.sources.defaultModelSelection === "project"
          ? resolved.settings.defaultModelSelection
          : null,
      scripts: resolveProjectScripts(settings, project),
    };
  };
});

// The project is already committed, so a failed Settings read must not report the create as failed.
const withSavedProjectSettingsAfterCreate = withSavedProjectSettings.pipe(
  Effect.orElseSucceed(() => (project: ProjectRecord) => project),
);

const launchProject = Effect.fn("mcp.launchProject")(function* (id: ProjectId) {
  const project = yield* (yield* Project.ProjectService)
    .getById(id)
    .pipe(Effect.mapError(unavailable));
  if (Option.isNone(project)) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "The project was not found.",
    });
  }
  return project.value;
});

const launchSettings = Effect.fn("mcp.launchSettings")(function* (project: ProjectRecord) {
  const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings.pipe(
    Effect.mapError(unavailable),
  );
  return resolveProjectSettings(settings, project.id, project).settings;
});

const launchChanged = () =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: "The project or its access changed during review. No thread was created.",
  });

/** Find the requesting run before creating anything. */
const launchParentRun = Effect.fn("mcp.launchParentRun")(function* (
  threads: ThreadManagement.ThreadManagementService["Service"],
  threadId: ThreadId,
) {
  const source = yield* threads
    .getThreadRecords(threadId, ["runs"])
    .pipe(Effect.mapError(unavailable));
  const run = ThreadManagement.latestActiveRun(source);
  if (run?.rootNodeId == null)
    return yield* new OrchestratorMcpFailure({
      code: "parent_not_active",
      message: "This chat has no active run to show the new thread in. No thread was created.",
    });
  return { id: run.id, rootNodeId: run.rootNodeId };
});

const approveProjectLaunch = Effect.fn("mcp.approveProjectLaunch")(function* (
  threads: ThreadManagement.ThreadManagementService["Service"],
  threadId: ThreadId,
  card: Effect.Success<ReturnType<typeof launchParentRun>>,
  destination: { projectId: ProjectId; threadId: ThreadId },
  prompt: string,
) {
  const commandId = CommandId.make(
    projectReviewKey(destination.projectId, destination.threadId) + (yield* newCommandId()),
  );
  const requestId = homeLaunchRequestId(commandId);
  const decision = yield* Effect.acquireUseRelease(
    threads
      .dispatch({
        type: "bot.home-launch.request",
        commandId,
        threadId,
        runId: card.id,
        nodeId: card.rootNodeId,
        prompt,
      })
      .pipe(Effect.mapError(dispatchFailure)),
    ({ sequence }) =>
      threads
        .streamStoredEventsFrom({
          threadId,
          afterSequence: sequence,
          eventType: "runtime-request.updated",
        })
        .pipe(
          Stream.map(({ event }) =>
            event.type === "runtime-request.updated" ? event.payload : undefined,
          ),
          Stream.filter((request) => request?.id === requestId && request.status !== "pending"),
          Stream.runHead,
          Effect.mapError(unavailable),
          Effect.timeoutOption("5 minutes"),
          Effect.map(Option.flatten),
        ),
    (_, exit) =>
      exit._tag === "Success" && Option.isSome(exit.value)
        ? Effect.void
        : threads
            .dispatch({
              type: "runtime-request.respond",
              commandId: CommandId.make(`cancel:${commandId}`),
              threadId,
              requestId,
              decision: "cancel",
            })
            .pipe(Effect.ignore),
  );
  if (
    Option.isNone(decision) ||
    decision.value?.status !== "resolved" ||
    decision.value.decision !== "accept"
  )
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message:
        "The user did not approve this launch. No thread was created. Stay in the current chat and do not retry.",
    });
  const current = yield* launchParentRun(threads, threadId);
  if (current.id !== card.id || current.rootNodeId !== card.rootNodeId)
    return yield* new OrchestratorMcpFailure({
      code: "parent_not_active",
      message: "The requesting run changed. No thread was created.",
    });
});

export const layer = McpToolAccess.toLayer(ProjectToolkit, {
  t3_thread_launch: McpToolAccess.startsThreads(
    (input) => input,
    (input, { runtimeMode, interactionMode, linkOrigin }) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const context = yield* readCaller();
        const { caller } = context;
        // A bot can keep working inside its project. Leaving that scope requires one reviewed launch.
        const source =
          caller?.bot &&
          (caller.bot.home ||
            input.scratch ||
            (input.projectId !== undefined && input.projectId !== caller.projectId))
            ? caller
            : undefined;
        if (
          source !== undefined &&
          (input.scratch === true ||
            input.projectId === undefined ||
            input.projectId === source.projectId)
        )
          return yield* new OrchestratorMcpFailure({
            code: "target_required",
            message:
              "When asking another project to start work, use only a project the user named: pass its projectId from t3_project_list. If the request fits no project or more than one, ask the user which project. No thread was created.",
          });
        const card =
          source === undefined ? undefined : yield* launchParentRun(context.threads, source.id);
        const shell = (id: ThreadId) =>
          context.threads.getThreadShell(id).pipe(Effect.mapError(unavailable));
        const namespace = source === undefined ? scope.requestNamespace : `bot-home:${source.id}`;
        // Without a caller key, only the same proposal in the same run is a retry.
        const requestKey = input.clientRequestId ?? (card && ([card.id, input] as const));
        let commandId =
          requestKey === undefined
            ? yield* newCommandId()
            : yield* launchCommandId(namespace, requestKey);
        if (source?.bot?.home && card && input.clientRequestId === undefined) {
          // Honor an accepted launch from a host that keyed only on the task title.
          const previous = yield* launchCommandId(
            namespace,
            `run:${card.id}:${input.projectId}:${input.title}`,
          );
          if ((yield* shell(homeWorkerId(previous))) || (yield* shell(ThreadId.make(previous))))
            commandId = previous;
        }
        const messageId = MessageId.make(commandId);
        const attachments = input.attachments ?? [];
        if (input.generateTitle === true && !input.message?.trim() && attachments.length === 0)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Title generation requires a message or attachments. No thread was created.",
          });
        const schemaProblem =
          input.outputSchema === undefined
            ? null
            : outputRequestProblem(input.outputSchema, {
                text: input.message ?? "",
                attachments: input.attachments,
              });
        if (schemaProblem !== null || (input.outputSchema !== undefined && !input.message))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: schemaProblem ?? "outputSchema needs a message that asks for the result.",
          });
        if (attachments.some((attachment) => !Claims.attachmentIsPendingUpload(attachment)))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A new thread accepts only pending attachment uploads.",
          });
        if (
          input.scratch === true &&
          (input.projectId !== undefined || input.workspaceStrategy !== undefined)
        )
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "scratch:true picks its own project and folder; omit projectId and workspaceStrategy.",
          });
        const projectId =
          input.scratch === true
            ? (yield* ManagedProjectFolders.ManagedProjectFolders.pipe(
                Effect.flatMap((folders) => folders.ensureScratchProject),
                Effect.mapError(
                  (error) =>
                    new OrchestratorMcpFailure({
                      code: "orchestration_error",
                      message: error.message,
                    }),
                ),
              )).projectId
            : yield* resolveProjectId(context, input.projectId);
        // A retry of an accepted launch replays it: it keeps the model it started
        // with and skips the checks only a new launch needs, which the project
        // may no longer pass, such as a base branch deleted since.
        // Older Home launches used the command id as the thread id. Keep both ids on retry.
        const originalId = ThreadId.make(commandId);
        const legacy = source?.bot?.home ? yield* shell(originalId) : null;
        const threadId = source && !legacy ? homeWorkerId(commandId) : originalId;
        const launched = requestKey === undefined ? null : (legacy ?? (yield* shell(threadId)));
        const launchedModel =
          launched === null || launched.deletedAt !== null ? undefined : launched.modelSelection;
        const replaying = launchedModel !== undefined;
        if (launched !== null && replaying && launched.projectId !== projectId)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "A launch retry must use the original project.",
          });
        const project =
          replaying && input.workspaceStrategy?.type !== "existing_worktree"
            ? undefined
            : yield* launchProject(projectId);
        if (project !== undefined && input.workspaceStrategy?.type === "existing_worktree")
          yield* assertProjectWorktree(project.workspaceRoot, input.workspaceStrategy.worktreePath);
        if (!replaying && input.modelSelection !== undefined) {
          const { instanceId, model } = input.modelSelection;
          const registry = yield* ProviderRegistry.ProviderRegistry;
          // The thread runs in this folder, whose own provider config can add models.
          const cwd =
            input.workspaceStrategy?.type === "existing_worktree"
              ? input.workspaceStrategy.worktreePath
              : project?.workspaceRoot;
          const requireModel = (
            providers: ReadonlyArray<ServerProvider>,
          ): Effect.Effect<void, OrchestratorMcpFailure> => {
            const provider = OrchestrationMcp.withWorkspaceModels(providers, cwd).find(
              (candidate) => candidate.instanceId === instanceId,
            );
            return provider === undefined
              ? Effect.void
              : OrchestrationMcp.requireAdvertisedModel(provider, model);
          };
          const checked = requireModel(yield* registry.getProviders);
          yield* cwd === undefined
            ? checked
            : checked.pipe(
                Effect.catchIf(
                  (error) => error.code === "model_unavailable",
                  () =>
                    Project.ProjectService.pipe(
                      Effect.flatMap((projects) => projects.workspaceScanDirectory(cwd)),
                      Effect.flatMap((scanCwd) =>
                        registry.refreshWorkspaceSnapshot({ instanceId, cwd, scanCwd }),
                      ),
                      Effect.flatMap(requireModel),
                    ),
                ),
              );
        }
        const projectSettings = replaying || !project ? undefined : yield* launchSettings(project);
        // An outside caller or bot handing off work that names no workspace follows the new-threads-in-a-worktree
        // default, as the composer does.
        const requestedStrategy =
          input.workspaceStrategy === undefined &&
          (caller === undefined || source !== undefined) &&
          project !== undefined &&
          projectSettings !== undefined &&
          (projectSettings.defaultThreadEnvMode ??
            (yield* projectFileThreadEnvMode(project.workspaceRoot))) === "worktree"
            ? yield* defaultWorktreeStrategy(project.workspaceRoot)
            : input.workspaceStrategy;
        // An omitted startFromOrigin follows the new-worktree setting, as the composer and
        // t3_worktree_handoff do. Otherwise a stale local branch silently becomes the base.
        const strategy =
          projectSettings !== undefined &&
          requestedStrategy?.type === "worktree" &&
          requestedStrategy.startFromOrigin === undefined
            ? {
                ...requestedStrategy,
                startFromOrigin: projectSettings.newWorktreesStartFromOrigin,
              }
            : requestedStrategy;
        // Reject unresolved base refs and blocked branch names before accepting a launch; worktree provisioning happens later.
        if (!replaying && strategy?.type === "worktree")
          yield* ThreadLaunch.ThreadLaunchService.pipe(
            Effect.flatMap((launches) =>
              launches.checkWorktreeBase({ projectId, workspaceStrategy: strategy }),
            ),
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({
                  code: "invalid_request",
                  message: `${error.message} No thread was created. ${worktreeCheckHint(error, strategy)}`,
                }),
            ),
          );
        // A caller outside a thread has nothing to inherit, so it starts with the
        // project's effective defaults, as the composer does. Its mode stays
        // within the ceiling it was approved with. The source chat's model and modes belong
        // to the bot, so its launches start the same way, capped at the caller's mode.
        const projectDefaults =
          caller === undefined || source !== undefined ? projectSettings : undefined;
        const modelSelection =
          input.modelSelection ??
          launchedModel ??
          (source === undefined ? caller?.modelSelection : undefined) ??
          (projectDefaults
            ? resolveNewThreadModelSelection({
                defaultSelection: projectDefaults.defaultModelSelection,
                fallbackSelection: projectDefaults.fallbackModelSelection,
                providers: yield* ProviderRegistry.ProviderRegistry.pipe(
                  Effect.flatMap((registry) => registry.getProviders),
                ),
                settings: projectDefaults,
                projectId,
                now: DateTime.toEpochMillis(yield* DateTime.now),
              }).selection
            : null) ??
          source?.modelSelection ??
          undefined;
        if (modelSelection === undefined)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "Pass modelSelection: the project has no default model. orchestrator_capabilities lists providers and models.",
          });
        // A project can require approval even when the source has full access.
        let startedRuntimeMode =
          projectDefaults !== undefined && (source !== undefined || input.runtimeMode === undefined)
            ? yield* resolveRuntimeMode(runtimeMode, projectDefaults.defaultRuntimeMode).pipe(
                Effect.orElseSucceed(() => runtimeMode),
              )
            : runtimeMode;
        let provider: ServerProvider | undefined;
        if (!replaying) {
          const providers = yield* (yield* ProviderRegistry.ProviderRegistry).getProviders;
          provider = providers.find((item) => item.instanceId === modelSelection.instanceId);
          startedRuntimeMode = yield* resolveRuntimeMode(startedRuntimeMode, input.runtimeMode, {
            modelSelection,
            supportedRuntimeModes: provider?.supportedRuntimeModes,
          });
        }
        if (source && card && !replaying) {
          if (!project || !projectSettings || !source.bot) return yield* unavailable();
          if (
            project.archivedAt != null ||
            project.deletedAt != null ||
            (yield* (yield* ManagedProjectFolders.ManagedProjectFolders).isScratchProject(
              projectId,
            ))
          )
            return yield* launchChanged();
          const { instanceId, model } = modelSelection;
          const modelName = provider?.models.find((item) => item.slug === model)?.name;
          const label = (id: string, name?: string) =>
            name && name !== id ? `${name} (${id})` : id;
          yield* approveProjectLaunch(
            context.threads,
            source.id,
            card,
            { projectId, threadId },
            [
              `Start a thread in ${project.title} (${project.workspaceRoot})?`,
              `Access: ${startedRuntimeMode.replaceAll("-", " ")}. Provider: ${label(instanceId, provider?.displayName)}. Model: ${label(model, modelName)}.`,
              strategy?.type === "worktree"
                ? `New worktree from ${strategy.baseRef}`
                : strategy?.type === "existing_worktree"
                  ? strategy.worktreePath
                  : "Project root",
              strategy?.branch,
              input.title,
              input.message,
              ...attachments.map(
                (file) =>
                  `${JSON.stringify(file.name)} · ${file.mimeType} · ${file.sizeBytes} bytes`,
              ),
            ]
              .filter(Boolean)
              .join("\n\n"),
          );
          const current = yield* launchProject(projectId);
          const currentSettings = yield* launchSettings(current);
          const sender = yield* shell(source.id);
          if (
            current.title !== project.title ||
            current.workspaceRoot !== project.workspaceRoot ||
            current.archivedAt != null ||
            current.deletedAt != null ||
            !sameProjectFolders(current.trackedFolders ?? [], project.trackedFolders ?? []) ||
            currentSettings.defaultRuntimeMode !== projectSettings.defaultRuntimeMode ||
            currentSettings.defaultThreadEnvMode !== projectSettings.defaultThreadEnvMode ||
            currentSettings.newWorktreesStartFromOrigin !==
              projectSettings.newWorktreesStartFromOrigin ||
            !sender ||
            sender.archivedAt != null ||
            sender.deletedAt != null ||
            sender.projectId !== source.projectId ||
            sender.bot?.id !== source.bot.id ||
            sender.bot.home !== source.bot.home ||
            sender.runtimeMode !== source.runtimeMode ||
            sender.interactionMode !== source.interactionMode
          )
            return yield* launchChanged();
          if (strategy?.type === "existing_worktree")
            yield* assertProjectWorktree(current.workspaceRoot, strategy.worktreePath);
          yield* (yield* BotService)
            .requireRevision(source.bot, "work")
            .pipe(Effect.mapError(launchChanged));
        }
        const result = yield* ThreadMessageIntake.launchThread({
          commandId,
          threadId,
          projectId,
          title: input.title,
          ...(input.generateTitle === undefined ? {} : { generateTitle: input.generateTitle }),
          ...(input.generateTitle === true ? {} : { titleRenamed: true }),
          modelSelection,
          runtimeMode: startedRuntimeMode,
          interactionMode,
          workspaceStrategy: strategy ?? { type: "root" },
          ...(input.message === undefined && attachments.length === 0
            ? {}
            : {
                initialMessage: {
                  messageId,
                  // A handoff never names the private source chat to the destination.
                  ...(caller === undefined || source !== undefined
                    ? {}
                    : { senderThreadId: caller.id }),
                  text: input.message ?? "",
                  attachments,
                  ...(input.outputSchema === undefined ? {} : { outputSchema: input.outputSchema }),
                },
              }),
          createdBy: "agent",
          creationSource: "mcp",
          ...(linkOrigin === undefined ? {} : { linkOrigin }),
          // Kept only alongside linkOrigin: thread.create drops it otherwise.
          ...(input.delegatedFrom === undefined ? {} : { delegatedFrom: input.delegatedFrom }),
          // A link's word for it, like `delegatedFrom`: nothing else may name a run.
          ...(linkOrigin === undefined || input.workflowRun === undefined
            ? {}
            : { workflowRun: input.workflowRun }),
        }).pipe(
          Effect.mapError((error) => {
            if (error._tag === "AttachmentClaimError") {
              return new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: error.message,
              });
            }
            if (error._tag === "ThreadManagementProviderInstanceDisabledError") {
              return new OrchestratorMcpFailure({
                code: "invalid_request",
                message: error.message,
              });
            }
            // The administrator's ceiling refuses the mode; say so rather than "unavailable".
            if (error._tag === "ThreadLaunchError" && isAboveCeilingError(error.cause)) {
              return new OrchestratorMcpFailure({
                code: "invalid_request",
                message: error.cause.message,
              });
            }
            return unavailable();
          }),
        );
        const thread = result.projection.thread;
        const run = result.projection.runs.find((run) => run.userMessageId === messageId);
        // The card follows the thread. A retried launch records the same card again, a no-op.
        if (source !== undefined && card !== undefined)
          yield* context.threads
            .dispatch({
              type: "thread.created.record",
              commandId: homeCardCommandId(thread.id),
              parentThreadId: source.id,
              parentRunId: card.id,
              parentNodeId: card.rootNodeId,
              targetThreadId: thread.id,
              targetRunId: run?.id ?? null,
            })
            .pipe(Effect.mapError(dispatchFailure));
        return {
          threadId: thread.id,
          link: McpInvocationContext.threadLinkFor(scope, thread.id, thread.title),
          projectId: thread.projectId,
          modelSelection: thread.modelSelection,
          runId: run?.id ?? null,
          status: run?.status ?? null,
        };
      }),
    // The launched thread carries the caller's link, if it has one.
    "stamped",
  ),
  t3_project_list: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const projects = yield* access;
      // Identities are resolved: linked environments find this side's project by repository.
      const page = yield* projects
        .listPage({ cursor: input.cursor ?? 0, limit: input.limit ?? 20 })
        .pipe(Effect.mapError(unavailable));
      return { ...page, projects: page.projects.map(yield* withSavedProjectSettings) };
    }),
  ),
  t3_project_read: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const projects = yield* access;
      const result = yield* projects.getById(input.projectId).pipe(Effect.mapError(unavailable));
      if (Option.isNone(result))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "The project was not found.",
        });
      return (yield* withSavedProjectSettings)(result.value);
    }),
  ),
  t3_project_create: McpToolAccess.writesEnvironment(
    ({ workspaceRoot, ...input }) =>
      Effect.gen(function* () {
        const projects = yield* Project.ProjectService;
        if (workspaceRoot === undefined) {
          // Only updates record model defaults; reject defaults that creation would silently drop.
          if (
            input.scripts !== undefined ||
            input.trackedFolders !== undefined ||
            input.createWorkspaceRootIfMissing !== undefined ||
            input.defaultModelSelection !== undefined
          )
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "A project started from its title takes only a title; set scripts or defaultModelSelection afterwards with t3_project_update.",
            });
          const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
          const created = yield* folders.createNamedProject({ name: input.title }).pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: error.message,
                }),
            ),
          );
          const project = yield* projects
            .getById(created.projectId)
            .pipe(
              Effect.mapError(unavailable),
              Effect.flatMap(
                Option.match({ onNone: () => Effect.fail(unavailable()), onSome: Effect.succeed }),
              ),
            );
          return {
            ...(yield* withSavedProjectSettingsAfterCreate)(project),
            ...(created.commitError === undefined ? {} : { commitError: created.commitError }),
          };
        }
        if (input.defaultModelSelection !== undefined && input.defaultModelSelection !== null)
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "Creating a project does not set its default model; set defaultModelSelection afterwards with t3_project_update.",
          });
        const commandId = yield* newCommandId();
        const created = yield* projects
          .create({ ...input, workspaceRoot, commandId, projectId: ProjectId.make(commandId) })
          .pipe(Effect.mapError(projectFailure));
        return (yield* withSavedProjectSettingsAfterCreate)(created);
      }),
    // Linked work may bring the repository it works in; an existing
    // registered workspace is still refused.
    { linkedCallers: "allowed" },
  ),
  t3_project_update: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const changes = yield* AgentSettingsChanges.AgentSettingsChanges;
      const source = McpInvocationContext.settingsChangeSource(
        yield* McpInvocationContext.McpInvocationContext,
      );
      const updated = yield* changes
        .updateProject({ ...input, commandId: yield* newCommandId() }, source)
        .pipe(Effect.mapError(projectFailure));
      return (yield* withSavedProjectSettings)(updated);
    }),
  ),
  t3_project_delete: McpToolAccess.writesEnvironment((input) =>
    Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      if (yield* folders.isScratchProject(input.projectId))
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            '"No project" is the built-in scratch project and cannot be deleted through MCP. The user can remove it in Settings.',
        });
      const projects = yield* Project.ProjectService;
      const clones = yield* ProjectCloneTracker.ProjectCloneTracker;
      return yield* mutateProjectWithClone(projects, clones, {
        ...input,
        type: "project.delete",
        commandId: yield* newCommandId(),
      }).pipe(Effect.mapError(projectFailure));
    }),
  ),
  t3_project_clone: McpToolAccess.writesEnvironment(
    (input) =>
      Effect.gen(function* () {
        const repositories = yield* Repositories.SourceControlRepositoryService;
        // Agents' MCP calls have their own long budget, and an aborted call interrupts git.
        return yield* repositories.cloneRepository(input, { timeoutMs: null }).pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: error.detail,
              }),
          ),
        );
      }),
    // An existing destination is never adopted.
    { linkedCallers: "allowed" },
  ),
});
