import {
  teamJobActive,
  type TeamRequest,
  type TeamAction,
  type TeamMailAction,
  type TeamJob,
  type BotDirectory,
  type AuthEnvironmentScope,
  clientRpcRequiredScopes,
  WS_METHODS,
  type TeamItem,
  type BotError,
  type TeamLocation,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { TextGeneration } from "../textGeneration/TextGeneration.ts";
import { BotService } from "./BotService.ts";
import type * as RepairAuthority from "./RepairAuthority.ts";
import type * as GoogleBrief from "./GoogleBrief.ts";
import { conflict } from "./checkout/FixStore.ts";
import * as TeamAuthority from "./TeamAuthority.ts";
import * as TeamSource from "./TeamSource.ts";
import * as TeamAnswers from "./TeamAnswers.ts";
import * as TeamHistory from "./TeamHistory.ts";
import * as TeamQuestions from "./TeamQuestions.ts";
import * as TeamRunner from "./TeamRunner.ts";

export function feedFor(
  history: Pick<Effect.Success<typeof TeamHistory.make>, "observe">,
  access: Pick<ReturnType<typeof TeamAuthority.make>, "visible">,
  changes: Stream.Stream<void, BotError>,
) {
  return (location: TeamLocation) =>
    history.observe(location).pipe(
      Stream.switchMap((rows) =>
        rows.length === 0
          ? Stream.succeed([])
          : Stream.merge(Stream.succeed(undefined), changes).pipe(
              Stream.mapEffect(() =>
                Effect.forEach(
                  rows,
                  (job) => {
                    const restricted: TeamItem = {
                      phase: "restricted",
                      createdAt: job.createdAt,
                      id: job.request.id,
                      active: teamJobActive(job),
                    };
                    if (job.request.research && !location.includeResearch)
                      return Effect.succeed<TeamItem>(restricted);
                    return access.visible(job).pipe(
                      Effect.match({
                        onSuccess: (): TeamItem => job,
                        onFailure: () => restricted,
                      }),
                    );
                  },
                  { concurrency: 2 },
                ),
              ),
            ),
      ),
    );
}

export function directoryFor(
  latest: Stream.Stream<ReadonlyArray<TeamJob>, BotError>,
  access: Pick<ReturnType<typeof TeamAuthority.make>, "visible">,
  changes: Stream.Stream<void, BotError>,
) {
  return (
    source: Stream.Stream<BotDirectory, BotError>,
    scopes: readonly AuthEnvironmentScope[],
  ) => {
    if (
      !clientRpcRequiredScopes(WS_METHODS.botsTeamFeed, {}).every((scope) => scopes.includes(scope))
    )
      return source;
    const statuses = latest.pipe(
      Stream.switchMap((jobs) =>
        !jobs.length
          ? Stream.succeed([])
          : Stream.merge(Stream.succeed(undefined), changes).pipe(
              Stream.mapEffect(() =>
                Effect.forEach(
                  jobs,
                  (job) =>
                    access.visible(job).pipe(
                      Effect.match({
                        onSuccess: () => ({
                          leadId: job.request.lead.id,
                          row: {
                            threadId: job.request.threadId,
                            count: job.steps.length,
                            ...(job.request.research && { research: true as const }),
                            phase: job.phase,
                            ...(job.replyDraft &&
                              !job.replyDraft.discarded &&
                              job.replyDraft.mail?.state !== "confirmed" && {
                                reviewDraft: true as const,
                              }),
                            createdAt: job.createdAt,
                          },
                        }),
                        onFailure: () => null,
                      }),
                    ),
                  { concurrency: 2 },
                ),
              ),
            ),
      ),
      Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
      Stream.catch(() => Stream.succeed([])),
    );
    return Stream.zipLatestWith(source, statuses, (data, results) => {
      if (!results.length) return data;
      return {
        ...data,
        bots: data.bots.map((bot) => {
          const teamProgress = results.flatMap((result) =>
            result?.leadId === bot.id ? [result.row] : [],
          );
          return bot.enabled && teamProgress.length ? { ...bot, teamProgress } : bot;
        }),
      };
    });
  };
}

export function replyTo(
  history: Pick<Effect.Success<typeof TeamHistory.make>, "get" | "reply">,
  authority: Pick<ReturnType<typeof TeamAuthority.make>, "visible">,
) {
  return Effect.fn("TeamRequests.reply")(function* (
    input: Extract<TeamAction, { action: "reply" }>,
  ) {
    const job = yield* history.get(input.id);
    yield* authority.visible(job);
    yield* history.reply(input);
    return { id: input.id };
  });
}

export function mailFor(
  history: Pick<Effect.Success<typeof TeamHistory.make>, "get" | "mail" | "delivered">,
  authority: Pick<ReturnType<typeof TeamAuthority.make>, "prepare">,
  google: Pick<GoogleBrief.Service, "authorizeMail" | "dispatch">,
) {
  return Effect.fn("TeamRequests.mail")(function* (input: TeamMailAction) {
    const job = yield* history.get(input.id);
    if (
      job.request.research ||
      job.request.threadId !== null ||
      job.plan.fingerprint !== input.fingerprint ||
      job.replyDraft?.revision !== input.revision ||
      job.replyDraft.discarded ||
      (input.command === "confirm" && job.replyDraft.mail?.state !== "review")
    )
      return yield* conflict();
    const { preview, verify } = yield* authority.prepare(job.request);
    if (preview.plan.fingerprint !== input.fingerprint) return yield* conflict();
    const delivery = { bot: job.request.lead, envelope: input.envelope, text: input.text };
    if (input.command === "review") {
      yield* google.authorizeMail(delivery);
      yield* history.mail(input);
    } else {
      const claim = verify.pipe(Effect.andThen(history.mail(input)));
      const result = yield* google.dispatch(delivery, claim);
      if (result === "confirmed") yield* history.delivered(input);
    }
    return { id: input.id };
  });
}

export const make = Effect.fn("TeamRequests.make")(function* (
  projects: Pick<Effect.Success<typeof RepairAuthority.make>, "project" | "changes">,
  google: GoogleBrief.Service,
) {
  const history = yield* TeamHistory.make;
  yield* history.recover.pipe(Effect.orDie);
  const authority = TeamAuthority.make({
    project: projects.project,
    source: yield* TeamSource.make,
    bots: yield* BotService,
    engine: yield* OrchestratorV2,
    settings: yield* ServerSettingsService,
    providers: yield* ProviderRegistry,
  });
  const answers = TeamAnswers.make(yield* TextGeneration);
  const reply = replyTo(history, authority);
  const mail = mailFor(history, authority, google);
  const runner = yield* TeamRunner.make({ authority, history, answers });
  const questions = yield* TeamQuestions.make({
    history,
    answers,
    authority,
    changes: projects.changes,
  });
  return {
    preview: (request: TeamRequest) =>
      authority.prepare(request).pipe(Effect.map(({ preview }) => preview)),
    action: (input: TeamAction) => {
      if (input.action === "reply") return reply(input);
      if (input.action === "mail") return mail(input);
      if (input.action === "share") return questions.share(input);
      return runner.action(input);
    },
    questions,
    directory: directoryFor(history.overview, authority, projects.changes),
    feed: feedFor(history, authority, projects.changes),
  };
});
