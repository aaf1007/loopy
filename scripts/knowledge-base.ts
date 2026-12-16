#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command } from "effect/cli";
import { collections, renderArticle } from "./knowledge-base/article.ts";
import { pages } from "./knowledge-base/pages.ts";

const encodeIndex = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

class DocumentError extends Schema.TaggedError<DocumentError, { readonly brand: unique symbol }>()(
  "DocumentError",
  {
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {}

export const buildKnowledgeBase = Effect.fn("buildKnowledgeBase")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* path.fromFileUrl(new URL("..", import.meta.url));
  const docs = path.join(root, "docs");
  const output = path.join(root, "build", "knowledge-base");
  const sources = yield* Effect.forEach(collections, (collection) =>
    fs.readDirectory(path.join(docs, collection.directory)).pipe(
      Effect.map((files) =>
        files
          .filter((file) => file.endsWith(".md"))
          .toSorted()
          .map((file) => ({
            collection,
            path: `${collection.directory}/${file}`,
          })),
      ),
    ),
  );
  const files = sources.flat();
  const paths = new Set(files.map((file) => file.path));
  const articles = yield* Effect.forEach(files, (file) =>
    Effect.gen(function* () {
      const markdown = yield* fs.readFileString(path.join(docs, file.path));
      return yield* Effect.try({
        try: () => renderArticle({ ...file, paths, markdown }),
        catch: (cause) => new DocumentError({ path: file.path, cause }),
      });
    }),
  );

  const rendered = pages(articles);
  const index = articles.map(({ title, url, sections, collection }) => ({
    title,
    url,
    sections,
    collection: collection.label,
  }));
  const browser = yield* fs.readFileString(path.join(docs, "site", "browser.js"));
  const encoded = yield* encodeIndex(index);
  // A classic script keeps section search available when opening the site directly from disk.
  const client = `(() => {const library = ${encoded};\n${browser}\n})();`;

  if (yield* fs.exists(output)) yield* fs.remove(output, { recursive: true });
  yield* fs.makeDirectory(output, { recursive: true });
  yield* fs.copy(path.join(docs, "internals", "images"), path.join(output, "images"));
  const brand = path.join(root, "assets", "loopy");
  yield* fs.copyFile(path.join(brand, "icon-192x192.png"), path.join(output, "loopy.png"));
  yield* fs.copyFile(
    path.join(brand, "illustrated", "mascot.webp"),
    path.join(output, "otter.webp"),
  );
  for (const file of ["styles.css", "lake.svg"]) {
    yield* fs.copyFile(path.join(docs, "site", file), path.join(output, file));
  }
  yield* fs.writeFileString(path.join(output, "browser.js"), client);
  for (const [name, html] of rendered) yield* fs.writeFileString(path.join(output, name), html);
  yield* Console.log(`Built ${articles.length} articles at ${path.join(output, "index.html")}`);
});

if (import.meta.main) {
  Command.run(
    Command.make("docs:build", {}, () => buildKnowledgeBase()),
    { version: "0.0.0" },
  ).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
