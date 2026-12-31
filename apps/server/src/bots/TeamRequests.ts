import {
  teamJobActive,
  type TeamRequest,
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
import * as TeamAuthority from "./TeamAuthority.ts";
import * as TeamSource from "./TeamSource.ts";
import * as TeamAnswers from "./TeamAnswers.ts";
import * as TeamHistory from "./TeamHistory.ts";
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
                  (job) =>
                    access.visible(job).pipe(
                      Effect.match({
                        onSuccess: (): TeamItem => job,
                        onFailure: (): TeamItem => ({
                          phase: "restricted",
                          createdAt: job.createdAt,
                          id: job.request.id,
                          active: teamJobActive(job),
                        }),
                      }),
                    ),
                  { concurrency: 2 },
                ),
              ),
            ),
      ),
    );
}

export const make = Effect.fn("TeamRequests.make")(function* (
  projects: Pick<Effect.Success<typeof RepairAuthority.make>, "project" | "changes">,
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
  const runner = yield* TeamRunner.make({ authority, history, answers });
  return {
    preview: (request: TeamRequest) =>
      authority.prepare(request).pipe(Effect.map(({ preview }) => preview)),
    action: runner.action,
    feed: feedFor(history, authority, projects.changes),
  };
});
