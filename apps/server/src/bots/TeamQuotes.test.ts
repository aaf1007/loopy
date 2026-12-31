import { assert, it } from "@effect/vitest";
import { BotError, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProjectStoreV2, type ProjectRow } from "../orchestration-v2/ProjectStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as History from "./TeamHistory.ts";
import * as Quotes from "./TeamQuotes.ts";
import { teamWorkspace } from "./TeamAuthority.ts";
import { teamJob as job } from "./team.testkit.ts";

const project: ProjectRow = {
  projectId: job.request.projectId!,
  title: "Snoodle",
  hasCustomTitle: true,
  workspaceRoot: "/repo",
  defaultModelSelection: null,
  defaultThreadEnvMode: null,
  autoPull: false,
  faviconPath: null,
  projectIcon: null,
  scripts: [],
  trackedFolders: [],
  archivedAt: null,
  pinnedAt: null,
  createdAt: job.createdAt,
  updatedAt: job.createdAt,
  deletedAt: null,
};

it.effect(
  "rechecks the home, project and teammate before passing a reviewed quote to its lead",
  () =>
    Effect.gen(function* () {
      let enabled = true;
      let current = project;
      const id = ThreadId.make("home");
      const thread = {
        id,
        projectId: project.projectId,
        bot: { ...job.request.lead, home: true, projectId: null },
        lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
        archivedAt: null,
        deletedAt: null,
        worktreePath: null,
      };
      const read = yield* Quotes.make(
        () => Effect.succeed(new Map([[job.request.lead.id, id]])),
        () =>
          enabled
            ? Effect.succeed({ members: job.plan.members })
            : Effect.fail(new BotError({ code: "denied", message: "no access" })),
      ).pipe(
        Effect.provide(Layer.mock(ProjectStoreV2)({ get: () => Effect.succeedSome(current) })),
      );
      const history = yield* History.make;
      yield* history.reserve({
        ...job,
        plan: { ...job.plan, workspace: yield* teamWorkspace(project.workspaceRoot, null) },
      });
      assert.deepEqual(yield* read(thread), []);
      const sharedAt = job.createdAt;
      yield* history.share(job, {
        id: job.request.id,
        memberId: job.steps[0]!.memberId,
        text: "Approved only.",
        edited: true,
        sharedAt,
      });
      assert.deepEqual(yield* read(thread), [
        { from: "Scout", edited: true, quote: "Approved only.", sharedAt },
      ]);
      assert.deepEqual(yield* read(thread, "2026-12-31T06:12:01.000Z"), []);
      assert.deepEqual(yield* read({ ...thread, id: ThreadId.make("other") }), []);
      assert.deepEqual(yield* read({ ...thread, bot: { ...thread.bot, home: false } }), []);
      for (const changed of [
        { ...project, workspaceRoot: "/moved" },
        { ...project, archivedAt: sharedAt },
      ]) {
        current = changed;
        assert.deepEqual(yield* read(thread), []);
      }
      current = project;
      enabled = false;
      assert.deepEqual(yield* read(thread), []);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
