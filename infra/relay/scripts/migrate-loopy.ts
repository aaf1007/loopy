import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const migrateLoopy = Effect.gen(function* () {
  const db = yield* PgDrizzle.makeWithDefaults();
  yield* migrate(db, { migrationsFolder: "./migrations/postgres" });
});

if (import.meta.main) {
  const main = Effect.gen(function* () {
    const url = yield* Config.schema(Schema.Redacted(Schema.NonEmptyString), "RELAY_MIGRATION_URL");
    yield* migrateLoopy.pipe(Effect.provide(PgClient.layer({ url, ssl: true })));
  });
  NodeRuntime.runMain(main);
}
