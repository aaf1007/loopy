import { acceptsWorkRevision } from "../BotStore.ts";
import {
  BotError,
  ProviderInstanceId,
  isBotHome,
  isListedThreadLineage,
  resolveProjectProviderInstanceEnabled,
  type FixJob,
  type FixProposal,
} from "@t3tools/contracts";
import { OrchestrationEventStore } from "../../persistence/OrchestrationEventStore.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Config from "../../config.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as Leads from "../../project/ThreadLeads.ts";
import * as Settings from "../../serverSettings.ts";
import * as Bots from "../BotService.ts";

const isBotError = Schema.is(BotError);
export const replay = ProviderInstanceId.make("devReplay");
export const denied = () =>
  new BotError({ code: "denied", message: "Access changed. Review this request again." });
export const unsupported = () =>
  new BotError({
    code: "unsupported",
    message: "This host needs the local Replay checkout runner.",
  });
export const unsafe = () =>
  new BotError({
    code: "invalid",
    message: "Choose a clean copy of the reviewed checkout fixture on main.",
  });

export const projectChanges = Effect.gen(function* () {
  const events = yield* OrchestrationEventStore;
  const bots = yield* Bots.BotService;
  const leads = yield* Leads.ThreadLeads;
  const settings = yield* Settings.ServerSettingsService;
  return Stream.merge(
    Stream.merge(bots.subscribe.pipe(Stream.drop(1)), leads.subscribe.pipe(Stream.drop(1))),
    Stream.merge(
      settings.streamChanges,
      Stream.unwrap(
        events.latestApplicationSequence.pipe(
          Effect.map((afterSequence) =>
            events.streamProjectedApplicationEvents({
              afterSequence,
              project: ({ sequence }) => ({ sequence }),
              filter: (event) =>
                "aggregateKind" in event
                  ? event.type === "project.deleted" || event.type === "project.meta-updated"
                  : event.event.type === "thread.archived" ||
                    event.event.type === "thread.deleted" ||
                    event.event.type === "thread.metadata-updated",
            }),
          ),
        ),
      ),
    ),
  ).pipe(
    Stream.map(() => undefined),
    Stream.mapError(denied),
  );
});

type Use = "view" | "launch" | "continue";

export const make = Effect.gen(function* () {
  const config = yield* Config.ServerConfig;
  const settings = yield* Settings.ServerSettingsService;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const executable = yield* HostProcess.ExecutablePath;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const threads = yield* Orchestrator.OrchestratorV2;
  const leads = yield* Leads.ThreadLeads;
  const bots = yield* Bots.BotService;
  const script = new URL("../../../scripts/dev-replay-agent.ts", import.meta.url);
  const parent = path.join(config.stateDir, "checkout-workers");
  const worktree = (jobId: string) => path.join(parent, jobId);
  const verifyOwner = Effect.fn("FixAuthority.verifyOwner")(
    function* ({ origin, projectId }: FixProposal, use: Use | "controls") {
      if (config.devUrl === undefined) return yield* unsupported();
      if (origin.kind === "home") {
        if (use === "controls")
          return { ...origin, revision: yield* bots.enabledRevision(origin.id) };
        yield* bots.requireRevision(origin, "work");
      }
      if (origin.kind === "thread") {
        const thread = yield* threads.getThreadShell(origin.threadId);
        if (
          !thread ||
          thread.archivedAt !== null ||
          thread.projectId !== projectId ||
          isBotHome(thread) ||
          !isListedThreadLineage(thread.lineage)
        )
          return yield* denied();
        if (use === "launch" || use === "controls") {
          const current = (yield* leads.read).leads.find(
            (value) => value.threadId === origin.threadId,
          );
          if (current?.completed) return yield* denied();
          if (use === "controls") {
            if (!current || origin.leadRevision === null) return yield* denied();
            return { ...origin, leadRevision: current.revision };
          }
          if ((current?.revision ?? null) !== origin.leadRevision) return yield* denied();
        }
      }
      return origin;
    },
    Effect.mapError((cause) => (isBotError(cause) ? cause : denied())),
  );
  const access = Effect.fn("FixAuthority.access")(
    function* (input: FixProposal, use: Use) {
      if (config.devUrl === undefined) return yield* unsupported();
      const { projectId, worker, origin } = input;
      const project = Option.getOrNull(yield* projects.get(projectId));
      if (!project || project.archivedAt !== null || project.deletedAt !== null)
        return yield* denied();
      yield* verifyOwner(input, use);
      let workerName: string | null = null;
      if (worker) {
        if (origin.kind === "home" && worker.id === origin.id) return yield* denied();
        yield* bots.requireRevision(worker, "work");
        const profile = yield* bots.get(worker.id);
        if (
          !acceptsWorkRevision(profile, worker.revision) ||
          profile.grants.length !== 0 ||
          !profile.enabled ||
          (profile.modelSelection !== null &&
            (profile.modelSelection.instanceId !== replay ||
              profile.modelSelection.model !== "checkout"))
        )
          return yield* denied();
        workerName = profile.name;
      }
      if (use !== "view") {
        const host = yield* settings.getSettings;
        const instance = host.providerInstances[replay];
        const local = instance?.config as Record<string, unknown> | undefined;
        const file = yield* path.fromFileUrl(script);
        if (
          !instance ||
          instance.driver !== "acpRegistry" ||
          !resolveProjectProviderInstanceEnabled(host, projectId, replay) ||
          local?.source !== "local" ||
          local.commandPath !== executable ||
          !Array.isArray(local.commandArgs) ||
          local.commandArgs.length !== 1 ||
          local.commandArgs[0] !== file ||
          Object.keys(local).some(
            (key) => !["source", "commandPath", "commandArgs", "enabled"].includes(key),
          ) ||
          !(yield* fs.exists(file))
        )
          return yield* unsupported();
        if (project.scripts.length !== 0) return yield* unsafe();
      }
      return { workspaceRoot: project.workspaceRoot, projectTitle: project.title, workerName };
    },
    Effect.mapError((cause) => (isBotError(cause) ? cause : denied())),
  );
  const check = Effect.fn("FixAuthority.check")(
    function* (job: FixJob, use: Use) {
      const grant = yield* access(job, use);
      if (
        job.workspaceRoot !== grant.workspaceRoot ||
        job.worktreePath !== worktree(job.jobId) ||
        job.workerName !== grant.workerName
      )
        return yield* denied();
      if (job.threadId) {
        const worker = yield* threads.getThreadShell(job.threadId);
        if (
          !worker ||
          worker.archivedAt !== null ||
          worker.projectId !== job.projectId ||
          worker.worktreePath !== job.worktreePath ||
          (worker.bot?.id ?? null) !== (job.worker?.id ?? null)
        )
          return yield* denied();
      }
    },
    Effect.mapError((cause) => (isBotError(cause) ? cause : denied())),
  );
  return {
    access,
    verifyOwner,
    check,
    conditions: bots.learnedConditions,
    worktree,
    ensureParent: fs
      .makeDirectory(parent, { recursive: true, mode: 0o700 })
      .pipe(Effect.mapError(unsafe)),
    changes: yield* projectChanges,
  };
});
