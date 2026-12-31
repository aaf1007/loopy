import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ProjectId, type BotProfile, type LearnedCheckRef } from "@t3tools/contracts";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerConfig } from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Bots from "./BotService.ts";
import { testCredential, testResolver } from "./fixture.ts";

export const shop = ProjectId.make("shop");
export const twin = ProjectId.make("shop-copy");
const profile: BotProfile = {
  name: "Bolt",
  avatar: "Bolt",
  soul: "Fix bugs.",
  modelSelection: null,
  memoryMode: "ask",
  enabled: true,
  grants: [],
};
export const text = "Run the saved cart check after an edit.";

export const savedCheck: LearnedCheckRef = {
  key: "a".repeat(64),
  kind: "file",
  test: "b".repeat(64),
  projectId: shop,
  jobId: "0b2a4104-14e9-481a-8fb3-18b7de070a01",
  baseSha: "c".repeat(40),
  revision: "d".repeat(64),
  passedAt: "2026-12-28T07:00:00.000Z",
};

export const learnedLayer = Bots.layer.pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(
    ServerConfig.layerTest(import.meta.dirname, { prefix: "learned-notes-" }).pipe(
      Layer.provideMerge(NodeServices.layer),
    ),
  ),
  Layer.provide(Layer.succeed(SecretResolver, testResolver(testCredential))),
  Layer.provideMerge(NodeCrypto.layer),
);

export const learnedBots = Effect.gen(function* () {
  const bots = yield* Bots.BotService;
  const sql = yield* SqlClient.SqlClient;
  // Two folders with the same name are still two projects.
  for (const [id, root] of [
    [shop, "/work/shop"],
    [twin, "/copy/shop"],
  ])
    yield* sql`INSERT INTO projection_projects (project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES (${id},'Shop',${root},'[]','2026-01-01','2026-01-01')`;
  const { id, revision } = yield* bots.write({ type: "create", profile });
  const other = yield* bots.write({ type: "create", profile: { ...profile, name: "Echo" } });
  return { bots, sql, id, revision, other: other.id };
});
