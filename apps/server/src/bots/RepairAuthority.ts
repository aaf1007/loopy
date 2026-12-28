import {
  BotError,
  isProviderAvailable,
  resolveProjectProviderInstanceEnabled,
  type RepairProposal,
  type ServerProvider,
  type ProjectRepair,
  type FixOrigin,
  type ProjectId,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Config from "../config.ts";
import { isNativeMaintenanceCommand } from "../orchestration-v2/CommandPolicy.ts";
import * as Claims from "../orchestration-v2/AttachmentClaims.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import { ThreadLeads } from "../project/ThreadLeads.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { BotService } from "./BotService.ts";
import { hash } from "./checkout/Checkout.ts";
import { denied, projectChanges, replay } from "./checkout/FixAuthority.ts";

export function supportsRepair(provider: ServerProvider, model: string, dev: boolean) {
  if (
    !provider.enabled ||
    !provider.installed ||
    !isProviderAvailable(provider) ||
    provider.supportedRuntimeModes?.includes("approval-required") === false ||
    provider.status !== "ready" ||
    !provider.models.some((m) => m.slug === model)
  )
    return false;
  if (provider.instanceId === replay && provider.driver === "acpRegistry") return dev;
  return (
    (provider.driver === "codex" || provider.driver === "claudeAgent") &&
    provider.auth.status === "authenticated"
  );
}

const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const isBotError = Schema.is(BotError);
const guard = (error: unknown) => (isBotError(error) ? error : denied());

export const make = Effect.gen(function* () {
  const projects = yield* ProjectStoreV2;
  const folders = yield* ManagedProjectFolders;
  const leads = yield* ThreadLeads;
  const bots = yield* BotService;
  const settings = yield* ServerSettingsService;
  const providers = yield* ProviderRegistry;
  const dev = (yield* Config.ServerConfig).devUrl !== undefined;

  const scope = Effect.fn("RepairAuthority.scope")(function* (
    origin: FixOrigin,
    projectId: ProjectId,
  ) {
    const project = Option.getOrNull(yield* projects.get(projectId));
    if (
      !project ||
      project.deletedAt !== null ||
      project.archivedAt !== null ||
      (yield* folders.isScratchProject(projectId))
    )
      return yield* denied();
    if (origin.kind === "home") yield* bots.requireRevision(origin);
    else if (origin.kind === "thread") {
      const lead = (yield* leads.read).leads.find(
        (l) => l.threadId === origin.threadId && l.projectId === projectId,
      );
      if (!lead || lead.completed || lead.revision !== origin.leadRevision) return yield* denied();
    } else return yield* denied();
    return { workspaceRoot: project.workspaceRoot, projectTitle: project.title };
  }, Effect.mapError(guard));

  const access = Effect.fn("RepairAuthority.access")(function* (input: RepairProposal) {
    const { worker, projectId, modelSelection, origin, screenshot } = input;
    if (isNativeMaintenanceCommand({ text: input.task, attachments: [] })) return yield* denied();
    const project = yield* scope(origin, projectId);
    const host = yield* settings.getSettings;
    const { instanceId, model } = modelSelection;
    const provider = (yield* providers.getProviders).find((p) => p.instanceId === instanceId);
    if (
      !provider ||
      !resolveProjectProviderInstanceEnabled(host, projectId, instanceId) ||
      !supportsRepair(provider, model, dev)
    )
      return yield* new BotError({
        code: "unsupported",
        message: "Choose a signed-in Codex or Claude model enabled for this project.",
      });
    if (
      screenshot &&
      (!Claims.attachmentIsPendingUpload(screenshot) ||
        !["image/png", "image/jpeg", "image/webp"].includes(screenshot.mimeType) ||
        !screenshot.sizeBytes)
    )
      return yield* new BotError({
        code: "invalid",
        message: "Attach a new screenshot to this request.",
      });
    let workerName = null;
    if (worker) {
      if (origin.kind === "home" && worker.id === origin.id) return yield* denied();
      const profile = yield* bots.get(worker.id);
      if (
        !profile.enabled ||
        profile.revision !== worker.revision ||
        profile.grants.length ||
        (profile.modelSelection && !modelSelectionsEqual(profile.modelSelection, modelSelection))
      )
        return yield* denied();
      workerName = profile.name;
    }
    const providerRevision = hash(
      yield* encode([
        provider.driver,
        provider.auth.profileId,
        provider.auth.email,
        host.providerInstances[instanceId],
      ]),
    );
    return { ...project, workerName, providerRevision };
  }, Effect.mapError(guard));

  const visible = Effect.fn("RepairAuthority.visible")(function* (job: ProjectRepair) {
    const project = yield* scope(job.origin, job.projectId);
    if (project.workspaceRoot !== job.workspaceRoot) return yield* denied();
    if (job.worker) yield* bots.requireRevision(job.worker);
  });
  return { scope, access, visible, changes: yield* projectChanges };
});
