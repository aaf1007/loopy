import * as NodeUtil from "node:util";
import {
  acceptsWorkRevision,
  BotError,
  supportsBotConnectors,
  type BotBinding,
  BotAssignment,
  type TeamMemberRef,
  type TeamRequest,
  isHomeResearch,
  isListedThreadLineage,
  isCodingAgent,
  MAX_BOT_RULES_PER_SCOPE,
  type BotConnectorTest,
  type BotDirectory,
  type BotDocument,
  type BotGrant,
  type BotMembership,
  type BotProfile,
  type BotStarter,
  type BotSelection,
  type BotWrite,
  type BotWriteResult,
  type MessageId,
  type OrchestrationV2AppThread,
  type ProjectId,
  type ThreadId,
  type RunId,
} from "@t3tools/contracts";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import { makeBotConnectorClient } from "./BotConnectorClient.ts";
import {
  applyNoteChange,
  botContext,
  eligibleNotes,
  memoryCandidates,
  recallNotes,
  suggestionKey,
  suggestionsFull,
  type NoteChange,
} from "./BotMemory.ts";
import { conflict, makeBotStore, type StoredProfile } from "./BotStore.ts";
import * as MemoryModel from "./MemoryModel.ts";
import { sensitiveSuggestion } from "./MemoryRequest.ts";
import * as TeamQuotes from "./TeamQuotes.ts";
import { makeLearnedNotes } from "./LearnedNotes.ts";

type BotThread = Pick<
  OrchestrationV2AppThread,
  "id" | "bot" | "botAssignment" | "projectId" | "archivedAt" | "deletedAt" | "lineage"
>;
const isSourceRevision = Schema.is(BotAssignment.fields.sourceRevision);
const invalid = (message: string) => new BotError({ code: "invalid", message });
const denied = () =>
  new BotError({ code: "denied", message: "This bot does not have permission to use that tool." });
const unsupported = () =>
  new BotError({
    code: "unsupported",
    message: "This bot has connectors. Choose Codex or Claude Code to use them.",
  });
const requireEnabled = (profile: StoredProfile) =>
  profile.enabled
    ? Effect.void
    : Effect.fail(
        new BotError({
          code: "disabled",
          message: "This bot is disabled. Restore it in Bots to continue.",
        }),
      );

const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const store = yield* makeBotStore;
  yield* store.resumeDeletions.pipe(
    Effect.catch(() => Effect.logWarning("Could not resume memory file cleanup.")),
  );
  const learned = yield* makeLearnedNotes(store);
  const search = yield* MemoryModel.make(store.directory).pipe(
    Effect.provide(FetchHttpClient.layer),
  );
  const client = makeBotConnectorClient(yield* SecretResolver, store.directory);
  const snapshot = Effect.fn("BotService.snapshot")(function* (): Effect.fn.Return<
    BotDirectory,
    BotError
  > {
    const profiles = yield* store.profiles();
    const connectors = yield* store.connectors();
    const homes = yield* store.homes();
    const summaries = profiles.map(
      ({
        membership,
        id,
        name,
        avatar,
        character,
        revision,
        workRevision,
        enabled,
        modelSelection,
        notes,
        grants,
        kind,
        autoDelegate,
        starter,
      }) => ({
        ...(membership ? { membership } : {}),
        ...(character ? { character } : {}),
        ...(kind ? { kind } : {}),
        ...(autoDelegate === undefined ? {} : { autoDelegate }),
        ...(workRevision === undefined ? {} : { workRevision }),
        ...(starter ? { starter } : {}),
        id,
        name,
        avatar,
        revision,
        enabled,
        modelSelection,
        pending: notes.filter((note) => note.status === "suggested").length,
        toolCount: grants.reduce((count, grant) => count + grant.tools.length, 0),
        needsReview: grants.some(
          (grant) =>
            !connectors.some(
              (connector) => connector.id === grant.id && connector.revision === grant.revision,
            ),
        ),
        homeThreadId: homes.get(id) ?? null,
      }),
    );
    const teammates = summaries.flatMap((bot) =>
      bot.membership ? [{ ...bot, membership: bot.membership }] : [],
    );
    return {
      connectors,
      bots: summaries.filter((bot) => !bot.membership),
      ...(teammates.length ? { teammates } : {}),
    };
  });
  const scopedProfile = Effect.fn("BotService.scopedProfile")(function* (
    id: string,
    leadId?: string,
  ) {
    const profile = yield* store.profile(id);
    if (profile.membership?.leadId !== leadId) return yield* denied();
    if (leadId) {
      const lead = yield* store.profile(leadId);
      if (lead.membership) return yield* denied();
      yield* requireEnabled(lead);
    }
    return profile;
  });
  const enabledRevision = Effect.fn("BotService.enabledRevision")(function* (id: string) {
    const profile = yield* scopedProfile(id);
    yield* requireEnabled(profile);
    return profile.revision;
  });
  const requireRevision = Effect.fn("BotService.requireRevision")(function* (
    input: {
      id: string;
      revision: number;
    },
    purpose: "edit" | "work" | "routine" = "edit",
  ) {
    const profile = yield* scopedProfile(input.id);
    yield* requireEnabled(profile);
    if (purpose === "routine" && isCodingAgent(profile)) return yield* denied();
    if (purpose !== "edit" && acceptsWorkRevision(profile, input.revision)) return;
    if (profile.revision !== input.revision) return yield* conflict();
  });
  const get = Effect.fn("BotService.get")(function* (
    id: string,
    leadId?: string,
  ): Effect.fn.Return<BotDocument, BotError> {
    const { soulVersion, ...settings } = yield* scopedProfile(id, leadId);
    const soul = yield* store.readSoul({ ...settings, soulVersion });
    const notes = yield* store.readNotes(id, settings.notes);
    return { ...settings, notes, soul };
  });
  const testConnector = Effect.fn("BotService.testConnector")(function* (input: BotConnectorTest) {
    yield* store.prepareDirectory;
    return yield* client.discover(input);
  });
  const checkGrants = Effect.fn("BotService.checkGrants")(function* (grants: readonly BotGrant[]) {
    const seen = new Set<string>();
    for (const grant of grants) {
      if (seen.has(grant.id) || new Set(grant.tools).size !== grant.tools.length)
        return yield* invalid("Select each connector and tool once.");
      seen.add(grant.id);
      const connector = yield* store.connector(grant.id);
      if (connector.revision !== grant.revision) return yield* conflict();
      if (grant.tools.some((name) => !connector.tools.some((tool) => tool.name === name)))
        return yield* denied();
    }
  });
  const saveMemory = Effect.fn("BotService.saveMemory")(function* (
    profile: StoredProfile,
    change: NoteChange,
    activityThreadId?: ThreadId,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const next = applyNoteChange({
      notes: profile.notes,
      change,
      now,
      version: yield* random.uuidV4(),
    });
    if (next instanceof Error) return yield* next;
    if (next.write)
      yield* store.writeText(profile.id, next.write.version, "MEMORY.md", next.write.text);
    const updated = {
      ...profile,
      notes: next.notes,
      revision: profile.revision + 1,
      workRevision: profile.workRevision ?? profile.revision,
    };
    if (change.action === "delete") return yield* store.deleteNote(updated, change.version);
    const event =
      activityThreadId &&
      !profile.membership &&
      change.action !== "dismiss" &&
      change.action !== "suggest"
        ? {
            threadId: activityThreadId,
            action: change.action,
            createdAt: now,
            projectId:
              change.action === "remember"
                ? change.projectId
                : profile.notes.find((note) => note.version === change.version)!.projectId,
          }
        : undefined;
    const result = yield* store
      .saveMemory(updated, event, change.action === "suggest" ? change.procedure : undefined)
      .pipe(
        Effect.tapError((error) =>
          error.code === "conflict" && next.write
            ? store.discardSuggestion(profile.id, next.write.version)
            : Effect.void,
        ),
      );
    if (
      "version" in change &&
      change.version &&
      profile.notes.some((note) => note.version === change.version && note.status === "suggested")
    ) {
      yield* store.discardSuggestion(profile.id, change.version);
    }
    return next.write ? { ...result, noteVersion: next.write.version } : result;
  });
  const saveProfile = Effect.fn("BotService.saveProfile")(function* (
    profile: BotProfile,
    previous?: StoredProfile,
    {
      starter = previous?.starter,
      membership = previous?.membership,
    }: {
      starter?: BotStarter | undefined;
      membership?: BotMembership | undefined;
    } = {},
  ) {
    if (
      membership &&
      (!profile.kind ||
        profile.grants.length ||
        profile.autoDelegate ||
        profile.memoryMode !== "manual")
    )
      return yield* invalid(
        "Teammates need an explicit role, manual memory and no connected apps or delegation.",
      );
    if (previous?.kind && profile.kind && previous.kind !== profile.kind)
      return yield* invalid("Create a new profile to change the kind of assistant.");
    if (starter && profile.kind && profile.kind !== (starter === "bolt" ? "coding" : "bot"))
      return yield* invalid("Choose a starter that matches the kind of assistant.");
    yield* checkGrants(profile.grants);
    const { soul, ...settings } = profile;
    const id = previous?.id ?? (yield* random.uuidV4());
    const soulVersion =
      previous && (yield* store.readSoul(previous)) === soul
        ? previous.soulVersion
        : yield* random.uuidV4();
    if (previous?.soulVersion !== soulVersion)
      yield* store.writeText(id, soulVersion, "SOUL.md", soul);
    const sameAuthority =
      previous &&
      previous.soulVersion === soulVersion &&
      previous.enabled === profile.enabled &&
      previous.kind === (profile.kind ?? previous.kind) &&
      previous.memoryMode === profile.memoryMode &&
      NodeUtil.isDeepStrictEqual(previous.modelSelection, profile.modelSelection) &&
      NodeUtil.isDeepStrictEqual(previous.grants, profile.grants) &&
      NodeUtil.isDeepStrictEqual(previous.membership, membership);
    return yield* store.saveProfile({
      ...(previous?.character && previous.avatar === profile.avatar
        ? { character: previous.character }
        : {}),
      ...(previous?.kind ? { kind: previous.kind } : {}),
      ...(previous?.autoDelegate !== undefined ? { autoDelegate: previous.autoDelegate } : {}),
      ...settings,
      localSearch: previous?.localSearch === true,
      id,
      revision: (previous?.revision ?? 0) + 1,
      workRevision: sameAuthority
        ? (previous.workRevision ?? previous.revision)
        : (previous?.revision ?? 0) + 1,
      ...(starter ? { starter } : {}),
      ...(membership ? { membership } : {}),
      soulVersion,
      notes: previous?.notes ?? [],
    });
  });
  const write = Effect.fn("BotService.write")(function* (
    input: BotWrite,
  ): Effect.fn.Return<BotWriteResult, BotError> {
    if (input.type === "create")
      return yield* saveProfile(input.profile, undefined, { starter: input.starter });
    if (input.type === "addTeammate") {
      yield* requireRevision(input.lead, "work");
      return yield* saveProfile(input.profile, undefined, {
        membership: { leadId: input.lead.id, role: input.role },
      });
    }
    if (input.type === "connect") {
      const { previous, name, connection } = input;
      const connectors = yield* store.connectors();
      const current = previous && connectors.find((saved) => saved.id === previous.id);
      if (previous && current?.revision !== previous.revision) return yield* conflict();
      if (
        connectors.some(
          (saved) => saved.name.toLowerCase() === name.toLowerCase() && saved.id !== previous?.id,
        )
      ) {
        return yield* invalid("A connector already uses this name.");
      }
      const tools = yield* testConnector(input);
      return yield* store.saveConnector({
        id: previous?.id ?? (yield* random.uuidV4()),
        revision: (previous?.revision ?? 0) + 1,
        name,
        app: input.app === undefined ? (current?.app ?? null) : input.app,
        type: connection.type,
        connection,
        tools,
      });
    }
    if (input.type === "disconnect") return yield* store.disconnect(input);
    const profile = yield* scopedProfile(
      input.id,
      input.type === "delegation" || input.type === "appTools" ? undefined : input.leadId,
    );
    if (profile.revision !== input.revision) return yield* conflict();
    if (input.type === "memorySearch") {
      if (input.enabled) {
        yield* requireEnabled(profile);
        yield* search.install;
      }
      if (profile.localSearch === input.enabled)
        return { id: profile.id, revision: profile.revision };
      return yield* store.saveProfile({
        ...profile,
        localSearch: input.enabled,
        revision: profile.revision + 1,
        workRevision: profile.workRevision ?? profile.revision,
      });
    }
    if (input.type === "appTools") {
      const next = { ...input.connector, tools: input.tools };
      if (next.tools.length) yield* requireEnabled(profile);
      // A different, stale connector must never block revocation.
      yield* checkGrants([next]);
      const current = profile.grants.find((grant) => grant.id === next.id);
      if (
        (!current && !next.tools.length) ||
        (current?.revision === next.revision &&
          current.tools.length === next.tools.length &&
          current.tools.every((tool) => next.tools.includes(tool)))
      )
        return { id: profile.id, revision: profile.revision };
      const grants = profile.grants.filter((grant) => grant.id !== next.id);
      if (next.tools.length) grants.push(next);
      if (grants.length > 16) return yield* invalid("Choose up to 16 connectors.");
      return yield* store.saveProfile({
        ...profile,
        grants,
        revision: profile.revision + 1,
        workRevision: profile.revision + 1,
      });
    }
    if (input.type === "delegation") {
      yield* requireEnabled(profile);
      if (!isCodingAgent(profile)) return yield* denied();
      if ((profile.autoDelegate !== false) === input.automatic)
        return { id: profile.id, revision: profile.revision };
      return yield* store.saveProfile({
        ...profile,
        autoDelegate: input.automatic,
        revision: profile.revision + 1,
        workRevision: profile.workRevision ?? profile.revision,
      });
    }
    if (input.type === "enable")
      return yield* store.saveProfile({
        ...profile,
        enabled: input.enabled,
        revision: input.revision + 1,
        workRevision: input.revision + 1,
      });
    if (input.type === "update") {
      if (input.role && !profile.membership) return yield* denied();
      const membership =
        input.role && profile.membership
          ? { ...profile.membership, role: input.role }
          : profile.membership;
      return yield* saveProfile(input.profile, profile, { membership });
    }
    if (profile.membership && input.change.action === "remember") {
      if (input.change.sourceThreadId || (profile.kind === "coding") !== !!input.change.projectId)
        return yield* invalid("Save an explicit note in this teammate's own scope.");
    }
    return yield* saveMemory(profile, input.change, input.activityThreadId);
  });

  const bind = Effect.fn("BotService.bind")(function* (input: {
    selection: BotSelection;
    expectedRevision?: number;
    projectId: ProjectId | null;
    driver: string | undefined;
  }): Effect.fn.Return<BotBinding, BotError> {
    const profile = yield* scopedProfile(input.selection.id, input.selection.leadId);
    yield* requireEnabled(profile);
    if (
      input.expectedRevision !== undefined &&
      !acceptsWorkRevision(profile, input.expectedRevision)
    )
      return yield* invalid("The selected bot has changed.");
    if (profile.kind === "coding" && input.projectId === null)
      return yield* invalid("Choose a project for this coding agent.");
    if (profile.kind === "bot" && !input.selection.home)
      return yield* invalid("Open this bot in its own conversation.");
    if (input.selection.home && input.projectId !== null)
      return yield* invalid("Home must start without a project.");
    if (
      input.selection.connectorAccess !== "none" &&
      profile.grants.length > 0 &&
      !supportsBotConnectors(input.driver)
    )
      return yield* unsupported();
    if (input.selection.home && (yield* store.homes()).has(profile.id))
      return yield* invalid("This bot already has a Home chat. Open it from Bots.");
    return { ...input.selection, projectId: input.projectId, revision: profile.revision };
  });
  const teamRoster = Effect.fn("BotService.teamRoster")(function* (
    request: Pick<TeamRequest, "lead" | "threadId" | "projectId" | "draft" | "briefs" | "research">,
    thread: BotThread | null,
  ) {
    const lead = yield* scopedProfile(request.lead.id);
    yield* requireEnabled(lead);
    if (!acceptsWorkRevision(lead, request.lead.revision)) return yield* conflict();
    if (request.threadId === null) {
      if (thread || isCodingAgent(lead)) return yield* denied();
    } else {
      if (
        !isCodingAgent(lead) ||
        !request.projectId ||
        (!thread && !request.draft) ||
        (yield* store.isPrivateWorker(request.threadId))
      )
        return yield* denied();
      if (
        thread &&
        (thread.id !== request.threadId ||
          thread.bot?.id !== lead.id ||
          thread.bot.home ||
          thread.bot.leadId ||
          thread.botAssignment ||
          thread.deletedAt ||
          thread.archivedAt ||
          !isListedThreadLineage(thread.lineage) ||
          thread.projectId !== request.projectId ||
          thread.bot.projectId !== request.projectId)
      )
        return yield* denied();
    }

    if (request.research) {
      if (!isHomeResearch(request)) return yield* denied();
      return { leadName: lead.name, members: [] };
    }
    const members = yield* Effect.forEach(request.briefs, (brief) =>
      Effect.gen(function* () {
        const profile = yield* scopedProfile(brief.member.id, lead.id);
        yield* requireEnabled(profile);
        if (
          !profile.kind ||
          !profile.membership ||
          profile.grants.length ||
          profile.autoDelegate ||
          (profile.kind === "bot" && brief.file !== undefined) ||
          (profile.kind === "coding" && !request.projectId)
        )
          return yield* denied();
        if (!acceptsWorkRevision(profile, brief.member.revision)) return yield* conflict();
        return {
          ...brief.member,
          name: profile.name,
          kind: profile.kind,
          role: profile.membership.role,
        };
      }),
    );
    if (
      request.threadId === null &&
      request.projectId &&
      !members.some((member) => member.kind === "coding")
    )
      return yield* denied();
    return { leadName: lead.name, members };
  });

  const assignmentTarget = Effect.fn("BotService.assignmentTarget")(function* ({
    parent,
    teammate,
    automatic,
  }: {
    parent: BotThread;
    teammate?: TeamMemberRef | undefined;
    automatic: boolean;
  }) {
    if (parent.botAssignment || parent.bot?.leadId || parent.bot?.home)
      return yield* invalid("Only a lead can assign project work.");
    if (!parent.bot) {
      if (teammate) return yield* denied();
      return;
    }
    const lead = yield* scopedProfile(parent.bot.id);
    yield* requireEnabled(lead);
    if (!isCodingAgent(lead)) {
      if (teammate || lead.kind === "bot") return yield* denied();
      return;
    }
    if (
      parent.archivedAt ||
      parent.deletedAt ||
      parent.projectId !== parent.bot.projectId ||
      parent.lineage.relationshipToParent === "subagent" ||
      parent.lineage.sideChat
    )
      return yield* denied();
    if (automatic && lead.autoDelegate === false)
      return yield* invalid("Automatic delegation is off for this agent.");
    if (!teammate) return { lead, member: null };
    const member = yield* scopedProfile(teammate.id, lead.id);
    yield* requireEnabled(member);
    if (!member.membership || member.kind !== "coding" || member.grants.length)
      return yield* invalid("Choose a coding teammate for project work.");
    if (!acceptsWorkRevision(member, teammate.revision)) return yield* conflict();
    return { lead, member: { ...member, membership: member.membership } };
  });
  const automaticTarget = Effect.fn("BotService.automaticTarget")(function* (
    parent: BotThread,
    teammate?: TeamMemberRef,
  ) {
    const target = yield* assignmentTarget({ parent, teammate, automatic: true });
    return target ? { model: target.member?.modelSelection ?? null } : null;
  });
  const assign = Effect.fn("BotService.assign")(function* (input: {
    parent: BotThread;
    teammate?: TeamMemberRef | undefined;
    automatic: boolean;
    sourceRevision?: string | undefined;
  }): Effect.fn.Return<{ bot?: BotBinding; botAssignment: BotAssignment } | undefined, BotError> {
    const { parent, teammate, automatic, sourceRevision } = input;
    const target = yield* assignmentTarget({ parent, teammate, automatic });
    if (!target) return;
    const { lead, member } = target;
    if (!isSourceRevision(sourceRevision))
      return yield* invalid("Assign work in a private worktree at a resolved project commit.");
    const botAssignment: BotAssignment = {
      lead: { id: lead.id, revision: lead.revision },
      projectId: parent.projectId,
      sourceRevision,
      automatic,
    };
    if (!member) return { botAssignment };
    return {
      bot: {
        id: member.id,
        leadId: lead.id,
        home: false,
        connectorAccess: "none",
        projectId: parent.projectId,
        revision: member.revision,
      },
      botAssignment: {
        ...botAssignment,
        member: {
          id: member.id,
          revision: member.revision,
          name: member.name,
          role: member.membership.role,
        },
      },
    };
  });

  const checkAssignment = Effect.fn("BotService.checkAssignment")(function* (thread: BotThread) {
    const assignment = thread.botAssignment;
    if (!assignment) return;
    if (
      thread.archivedAt ||
      thread.deletedAt ||
      thread.lineage.relationshipToParent !== "subagent" ||
      !thread.lineage.parentThreadId ||
      assignment.projectId !== thread.projectId ||
      assignment.member?.id !== thread.bot?.id ||
      (thread.bot &&
        (assignment.lead.id !== thread.bot.leadId ||
          thread.bot.revision !== assignment.member?.revision ||
          thread.bot.home ||
          thread.bot.projectId !== thread.projectId ||
          thread.bot.connectorAccess !== "none"))
    )
      return yield* denied();
    yield* requireRevision(assignment.lead, "work");
  });
  const forThread = Effect.fn("BotService.forThread")(function* (thread: BotThread) {
    if (
      !thread.bot ||
      (thread.lineage.relationshipToParent === "subagent" && !thread.botAssignment) ||
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      (thread.bot.projectId !== null && thread.projectId !== thread.bot.projectId)
    ) {
      return yield* denied();
    }
    yield* checkAssignment(thread);
    const profile = yield* scopedProfile(thread.bot.id, thread.bot.leadId);
    yield* requireEnabled(profile);
    if (thread.botAssignment && !acceptsWorkRevision(profile, thread.bot.revision))
      return yield* conflict();
    return {
      profile,
      threadGrants: thread.bot.connectorAccess === "none" ? [] : profile.grants,
      projectId: thread.bot.projectId,
    };
  });
  const requireCodingLead = Effect.fn("BotService.requireCodingLead")(function* (
    thread: BotThread,
  ) {
    const { profile, projectId } = yield* forThread(thread);
    if (!projectId || profile.kind !== "coding" || thread.bot?.leadId || thread.botAssignment)
      return yield* denied();
  });
  const requireAssignment = Effect.fn("BotService.requireAssignment")(function* (
    thread: BotThread,
  ) {
    if (!thread.botAssignment) return yield* denied();
    if (thread.bot) yield* forThread(thread);
    else yield* checkAssignment(thread);
  });
  const prepareTurn = Effect.fn("BotService.prepareTurn")(
    function* (input: {
      readonly thread: BotThread;
      readonly runId: RunId;
      readonly query: string;
      readonly driver: string | undefined;
    }) {
      if (input.thread.botAssignment && !input.thread.bot) {
        yield* checkAssignment(input.thread);
        return "Work only on this assignment. You have no team or connected apps. Return a concise result and verification evidence to the lead.";
      }
      const { profile, projectId, threadGrants } = yield* forThread(input.thread);
      const hasBotTools = supportsBotConnectors(input.driver);
      if (threadGrants.length > 0 && !hasBotTools) return yield* unsupported();
      const soul = yield* store.readSoul(profile);
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const candidates = memoryCandidates(
        eligibleNotes(profile.notes, projectId, now),
        input.query,
      );
      const semantic = profile.localSearch ? yield* search.offline : undefined;
      const currentChecks =
        projectId && !profile.membership
          ? learned.eligible(profile.id, projectId)
          : Effect.succeed([]);
      const checks = yield* currentChecks;
      const notes = recallNotes(
        yield* store.readNotes(profile.id, candidates),
        input.query,
        yield* learned.texts(profile.id, checks),
        semantic,
      );
      const team =
        projectId && isCodingAgent(profile) && !profile.membership
          ? profile.autoDelegate === false || !input.driver || input.thread.lineage.sideChat
            ? "solo"
            : yield* store.codingTeam(profile.id)
          : undefined;
      // Keep disk reads and model setup outside the short transaction that commits this receipt.
      const verify = Effect.gen(function* () {
        const current = yield* forThread(input.thread);
        if (current.profile.revision !== profile.revision) return false;
        const at = DateTime.toEpochMillis(yield* DateTime.now);
        if (notes.some((note) => note.expiresAt && Date.parse(note.expiresAt) <= at)) return false;
        if (!checks.length) return true;
        const latest = yield* currentChecks;
        return checks.every((check) => latest.some((item) => item.version === check.version));
      });
      yield* store.recordTurn(
        input.thread.id,
        {
          id: profile.id,
          revision: profile.revision,
          runId: input.runId,
          projectId,
          versions: notes.map((note) => note.version),
          matches: notes.map(({ version, reason }) => ({ version, reason })),
          search: semantic ? "local" : profile.localSearch ? "offline" : "text",
        },
        verify,
      );
      return botContext({
        profile: { ...profile, grants: threadGrants, soul },
        team,
        member: profile.membership && {
          role: profile.membership.role,
          sourceRevision: input.thread.botAssignment?.sourceRevision,
        },
        revision: profile.revision,
        notes,
        hasBotTools,
        home: input.thread.bot?.home === true,
      });
    },
    Effect.retry({ times: 1, while: (error: BotError) => error.code === "conflict" }),
  );

  const tools = Effect.fn("BotService.tools")(function* (thread: BotThread) {
    const { threadGrants } = yield* forThread(thread);
    const connectors = yield* store.connectors();
    const allowed = [];
    for (const grant of threadGrants) {
      if (!connectors.some((entry) => entry.id === grant.id && entry.revision === grant.revision))
        continue;
      const connector = yield* store.connector(grant.id);
      if (connector.revision !== grant.revision) continue;
      for (const tool of connector.tools) {
        if (grant.tools.includes(tool.name)) allowed.push({ connector: connector.name, ...tool });
      }
    }
    return allowed;
  });
  const call = Effect.fn("BotService.call")(function* (
    thread: BotThread,
    input: {
      connector: string;
      tool: string;
      args: Record<string, unknown>;
    },
  ) {
    const { threadGrants } = yield* forThread(thread);
    const summary = (yield* store.connectors()).find((entry) => entry.name === input.connector);
    const permitted = (grants: readonly BotGrant[]) =>
      grants.some(
        (grant) =>
          grant.id === summary?.id &&
          grant.revision === summary.revision &&
          grant.tools.includes(input.tool),
      );
    if (!summary || !permitted(threadGrants)) return yield* denied();
    const connector = yield* store.connector(summary.id);
    if (connector.revision !== summary.revision) return yield* denied();
    const checkGrant = Effect.gen(function* () {
      const current = yield* forThread(thread);
      if (
        !permitted(current.threadGrants) ||
        (yield* store.connector(summary.id)).revision !== summary.revision
      ) {
        return yield* denied();
      }
    });
    return yield* client.call({
      connection: connector.connection,
      tool: input.tool,
      args: input.args,
      checkGrant,
    });
  });
  const observePractice = Effect.fn("BotService.observePractice")(function* (
    thread: BotThread,
    runId: RunId,
  ) {
    const { profile, projectId } = yield* forThread(thread);
    if (
      !projectId ||
      !isCodingAgent(profile) ||
      profile.memoryMode !== "ask" ||
      profile.membership ||
      thread.botAssignment ||
      thread.lineage.sideChat ||
      thread.bot?.home ||
      suggestionsFull(profile.notes) ||
      (yield* store.isPrivateWorker(thread.id))
    )
      return;
    const procedure = yield* store.observePractice({
      profile,
      projectId,
      threadId: thread.id,
      runId,
    });
    if (!procedure) return;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const rules = eligibleNotes(profile.notes, projectId, now).filter(
      (n) => n.use === "always" && n.projectId === projectId,
    );
    yield* saveMemory(profile, {
      action: "suggest",
      procedure,
      projectId,
      sourceThreadId: thread.id,
      use: rules.length < MAX_BOT_RULES_PER_SCOPE ? "always" : "relevant",
      text: `After editing this project, check the affected code with ${procedure.runner} and review any failures. For visual changes, also inspect the rendered result.`,
    });
  });
  const suggest = Effect.fn("BotService.suggest")(
    function* (
      thread: BotThread,
      input: { text: string; scope: "project" | "bot"; sourceMessageId?: MessageId },
    ) {
      const { profile, projectId } = yield* forThread(thread);
      if (
        profile.memoryMode !== "ask" ||
        profile.membership ||
        thread.botAssignment ||
        thread.lineage.sideChat ||
        (input.scope === "project" && !projectId) ||
        (yield* store.isPrivateWorker(thread.id))
      )
        return yield* denied();
      const text = input.text.trim();
      if (!text || text.length > 600)
        return yield* invalid("Keep the proposed memory under 600 characters.");
      if (sensitiveSuggestion(text))
        return yield* invalid("Keep credentials out of proposed notes.");
      const scope = input.scope === "project" ? projectId : null;
      const sameScope = profile.notes.filter((note) => note.projectId === scope);
      const pending = sameScope.filter((note) => note.status === "suggested");
      const active = eligibleNotes(sameScope, scope, DateTime.toEpochMillis(yield* DateTime.now));
      const key = suggestionKey(text);
      const candidates = yield* store.readNotes(profile.id, [
        ...pending,
        ...memoryCandidates(active, text),
      ]);
      const match = candidates.find((note) => suggestionKey(note.text) === key);
      if (match) return { pending: match.status === "suggested" };
      yield* saveMemory(profile, {
        action: "suggest",
        text,
        ...(input.sourceMessageId && { sourceMessageId: input.sourceMessageId }),
        sourceThreadId: thread.id,
        projectId: scope,
      });
      return { pending: true };
    },
    Effect.retry({ times: 1, while: (error: BotError) => error.code === "conflict" }),
  );
  return {
    readLearned: learned.read,
    learnedAccess: learned.access,
    learnedConditions: learned.conditions,
    learnedTexts: learned.texts,
    changeLearned: learned.change,
    learnedChanges: learned.changes,
    profileChanges: store.changes,
    subscribe: store.changes.pipe(Stream.mapEffect(snapshot)),
    notify: store.notify,
    get,
    enabledRevision,
    requireRevision,
    getConnector: store.connector,
    lastTurn: store.lastTurn,
    observePractice,
    testConnector,
    write,
    bind,
    assign,
    automaticTarget,
    requireAssignment,
    requireCodingLead,
    teamRoster,
    teamQuotes: yield* TeamQuotes.make(store.homes, teamRoster),
    prepareTurn,
    tools,
    call,
    suggest,
  };
});

export class BotService extends Context.Service<BotService, Effect.Success<typeof make>>()(
  "t3/bots/BotService",
) {}
export const layer = Layer.effect(BotService, make).pipe(Layer.provide(ProjectStore.layer));
