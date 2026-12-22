import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  ProjectId,
  PullRequestOperationError,
  type PullRequestRef,
  type RepositoryIdentity,
  SourceControlProviderKind,
  ThreadId,
} from "@t3tools/contracts";
import type { ProviderMediaUpload } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { browserScreenshotPrefix } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as PullRequestMedia from "./PullRequestMedia.ts";
import * as PullRequestService from "./PullRequestService.ts";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ascii = (text: string) => Array.from(text, (character) => character.charCodeAt(0));
const MP4 = [0, 0, 0, 24, ...ascii("ftypisom"), 0, 0, 2, 0];
const HEIC = [0, 0, 0, 24, ...ascii("ftypheic"), 0, 0, 0, 0];

const THREAD_ID = ThreadId.make("thread-media");
const ref: PullRequestRef = {
  projectId: ProjectId.make("project-media"),
  host: "github.com",
  repository: "acme/shop",
  number: 12,
};
const identity: RepositoryIdentity = {
  canonicalKey: "github.com/acme/shop",
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: "https://github.com/Acme/Shop.git",
  },
  provider: SourceControlProviderKind.make("github"),
  displayName: "Acme/Shop",
  owner: "Acme",
  name: "Shop",
};

const failure = (detail: string) =>
  new PullRequestOperationError({ operation: "putMedia", detail });

/** A checkout on disk, and a host that keeps one description and refuses what `refuses` says. */
const setup = Effect.fn("setupPullRequestMedia")(function* (
  options: {
    readonly body?: string;
    readonly identity?: RepositoryIdentity | null;
    readonly withoutStorage?: ReadonlyArray<string>;
  } = {},
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const checkout = yield* fileSystem.makeTempDirectoryScoped({ prefix: "pr-media-checkout-" });
  const elsewhere = yield* fileSystem.makeTempDirectoryScoped({ prefix: "pr-media-elsewhere-" });
  const write = Effect.fn("write")(function* (directory: string, name: string, bytes: number[]) {
    const file = path.join(directory, name);
    yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
    yield* fileSystem.writeFile(file, Uint8Array.from(bytes));
    return file;
  });
  const host = {
    body: options.body ?? "",
    edits: [] as Array<unknown>,
    uploads: [] as Array<ProviderMediaUpload>,
    opened: [] as Array<string>,
    refuses: (_: ProviderMediaUpload): boolean => false,
  };
  const layer = PullRequestMedia.layer.pipe(
    Layer.provide(
      Layer.mock(PullRequestService.PullRequestService)({
        currentBody: () => Effect.sync(() => host.body).pipe(Effect.tap(() => Effect.yieldNow)),
        openMedia: ({ repository }) =>
          Effect.suspend(() => {
            host.opened.push(repository);
            return options.withoutStorage?.includes(repository)
              ? Effect.fail(failure(`${repository} has no media release.`))
              : Effect.succeed({
                  put: (file: ProviderMediaUpload) =>
                    Effect.suspend(() => {
                      if (host.refuses(file)) return Effect.fail(failure("Upload refused."));
                      host.uploads.push(file);
                      return Effect.succeed(`https://media.test/${file.sha256}.${file.extension}`);
                    }),
                });
          }),
        update: ({ title, body }) =>
          Effect.sync(() => {
            host.edits.push({ title, body });
            if (body !== undefined) host.body = body;
          }),
      }),
    ),
  );
  const media = yield* PullRequestMedia.PullRequestMedia.pipe(Effect.provide(layer));
  const target = {
    thread: { id: THREAD_ID, worktreePath: checkout },
    project: {
      id: ref.projectId,
      workspaceRoot: elsewhere,
      repositoryIdentity: options.identity === undefined ? identity : options.identity,
    },
  };
  const check = (
    files: ReadonlyArray<string | PullRequestMedia.PullRequestMediaInput>,
    existing: PullRequestRef | undefined = ref,
  ) =>
    media.check({
      ...target,
      ...(existing === undefined ? {} : { ref: existing }),
      media: files.map((file) => (typeof file === "string" ? { path: file, alt: "Shot" } : file)),
    });
  return { config, fileSystem, path, checkout, elsewhere, write, host, media, target, check };
});

const layerTest = ServerConfig.layerTest(process.cwd(), { prefix: "pr-media-test-" }).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.layer(layerTest)("PullRequestMedia", (it) => {
  it.effect("shows images, links recordings, and keeps the rest of the description as it was", () =>
    Effect.gen(function* () {
      const body = "## Why\r\n\r\nSee [the issue](https://acme.test/1).\r\n";
      const { checkout, write, host, media, check } = yield* setup({ body });
      yield* write(checkout, "shots/before.png", [...PNG, 1]);
      yield* write(checkout, "flow.mp4", MP4);
      const files = yield* check([
        { path: "shots/before.png", alt: "Before] <b>", caption: "Old\nlayout_v1" },
        { path: "flow.mp4", alt: "Checkout flow" },
      ]);
      const results = yield* media.attach({ ref, media: files });
      const [image, video] = host.uploads;
      expect(image).toMatchObject({ number: 12, extension: "png", contentType: "image/png" });
      expect(Array.from(image!.bytes)).toEqual([...PNG, 1]);
      expect(video).toMatchObject({ extension: "mp4", contentType: "video/mp4" });
      const imageUrl = `https://media.test/${image!.sha256}.png`;
      const videoUrl = `https://media.test/${video!.sha256}.mp4`;
      expect(results).toEqual([
        { path: "shots/before.png", status: "attached", url: imageUrl },
        { path: "flow.mp4", status: "attached", url: videoUrl },
      ]);
      expect(host.edits).toEqual([
        {
          title: undefined,
          body: `${body}\n\n![Before\\] \\<b\\>](${imageUrl})\n\n_Old layout\\_v1_\n\n[Checkout flow](${videoUrl})`,
        },
      ]);
    }),
  );

  it.effect("adds only the missing link when a partly failed call is repeated", () =>
    Effect.gen(function* () {
      const { checkout, write, host, media, check } = yield* setup({ body: "Text" });
      yield* write(checkout, "one.png", [...PNG, 1]);
      yield* write(checkout, "two.png", [...PNG, 2]);
      const files = yield* check(["one.png", "two.png"]);
      host.refuses = ({ bytes }) => bytes.at(-1) === 2;
      expect(yield* media.attach({ ref, media: files })).toMatchObject([
        { path: "one.png", status: "attached" },
        { path: "two.png", status: "failed", detail: expect.stringContaining("Upload refused.") },
      ]);
      const first = host.body;

      host.refuses = () => false;
      expect(yield* media.attach({ ref, media: files })).toMatchObject([
        { path: "one.png", status: "already-attached" },
        { path: "two.png", status: "attached" },
      ]);
      expect(host.body.startsWith(`${first}\n\n![Shot](`)).toBe(true);
      expect(host.body.match(/!\[Shot\]/g)).toHaveLength(2);

      yield* media.attach({ ref, media: files });
      expect(host.edits).toHaveLength(2);
    }),
  );

  it.effect("puts a rewritten title and body in the same edit, even when every upload fails", () =>
    Effect.gen(function* () {
      const { checkout, write, host, media, check } = yield* setup({ body: "Old" });
      yield* write(checkout, "one.png", PNG);
      const files = yield* check(["one.png"]);
      yield* media.attach({ ref, media: files, title: "Title", body: "New" });
      expect(host.edits).toEqual([
        { title: "Title", body: expect.stringMatching(/^New\n\n!\[Shot\]/) },
      ]);
      host.refuses = () => true;
      yield* media.attach({ ref, media: files, body: "Newer" });
      expect(host.body).toBe("Newer");
      yield* media.attach({ ref, media: files });
      expect(host.edits).toHaveLength(2);
    }),
  );

  it.effect("keeps both links when two calls edit one description at once", () =>
    Effect.gen(function* () {
      const { checkout, write, host, media, check } = yield* setup();
      yield* write(checkout, "one.png", [...PNG, 1]);
      yield* write(checkout, "two.png", [...PNG, 2]);
      const files = yield* check(["one.png", "two.png"]);
      yield* Effect.forEach(files, (file) => media.attach({ ref, media: [file] }), {
        concurrency: "unbounded",
      });
      expect(host.body.match(/!\[Shot\]/g)).toHaveLength(2);
    }),
  );

  it.effect("refuses files outside the checkout, however the path reaches them", () =>
    Effect.gen(function* () {
      const { fileSystem, path, checkout, elsewhere, write, check } = yield* setup();
      const secret = yield* write(elsewhere, "secret.png", PNG);
      yield* fileSystem.symlink(secret, path.join(checkout, "link.png"));
      yield* fileSystem.symlink(elsewhere, path.join(checkout, "folder"));
      yield* fileSystem.link(secret, path.join(checkout, "hard.png"));
      const problem = (file: string) => check([file]).pipe(Effect.flip);
      for (const file of [
        secret,
        path.relative(checkout, secret),
        "link.png",
        "folder/secret.png",
        "//server/share/shot.png",
      ]) {
        expect(yield* problem(file)).toMatchObject({ path: file, problem: "outside" });
      }
      expect(yield* problem("hard.png")).toMatchObject({ problem: "unreadable" });
      expect(yield* problem("none.png")).toMatchObject({ problem: "unreadable" });
      expect(yield* problem("..")).toMatchObject({ problem: "outside" });
    }),
  );

  it.effect(
    "refuses browser screenshots without a matching thread and other threads' attachments",
    () =>
      Effect.gen(function* () {
        const { config, write, check } = yield* setup();
        const uuid = "0b9f8a52-3a55-4c0e-9f43-6a2a4f0f9d11";
        const screenshot = yield* write(config.browserArtifactsDir, "shot.png", PNG);
        const saved = (id: string) =>
          write(config.browserArtifactsDir, `${browserScreenshotPrefix(id)}site.png`, PNG);
        const ownShot = yield* saved(THREAD_ID);
        const otherShot = yield* saved("thread-other");
        const own = yield* write(config.attachmentsDir, `thread-media-${uuid}-mp4.mp4`, MP4);
        const other = yield* write(config.attachmentsDir, `thread-other-${uuid}.png`, PNG);
        expect(yield* check([screenshot]).pipe(Effect.flip)).toMatchObject({ problem: "outside" });
        expect(yield* check([otherShot]).pipe(Effect.flip)).toMatchObject({ problem: "outside" });
        expect(yield* check([ownShot, own])).toHaveLength(2);
        expect(yield* check([other]).pipe(Effect.flip)).toMatchObject({ problem: "outside" });
      }),
  );

  it.effect("refuses other content under a media name, and files past the size limit", () =>
    Effect.gen(function* () {
      const { fileSystem, checkout, write, check } = yield* setup();
      yield* write(checkout, "env.png", ascii("TOKEN=1"));
      yield* write(checkout, "page.svg", ascii("<svg></svg>"));
      yield* write(checkout, "photo.mp4", HEIC);
      yield* write(checkout, "empty.png", []);
      for (const file of ["env.png", "page.svg", "photo.mp4", "empty.png"]) {
        expect(yield* check([file]).pipe(Effect.flip)).toMatchObject({ problem: "unsupported" });
      }
      const large = yield* write(checkout, "large.png", PNG);
      yield* fileSystem.truncate(large, 10 * 1024 * 1024);
      expect(yield* check(["large.png"])).toHaveLength(1);
      yield* fileSystem.truncate(large, 10 * 1024 * 1024 + 1);
      expect(yield* check(["large.png"]).pipe(Effect.flip)).toMatchObject({ problem: "too-large" });
      const recording = yield* write(checkout, "large.mp4", MP4);
      yield* fileSystem.truncate(recording, 50 * 1024 * 1024 + 1);
      expect(yield* check(["large.mp4"]).pipe(Effect.flip)).toMatchObject({ problem: "too-large" });
    }),
  );

  it.effect("reports a file swapped for a link after it was checked", () =>
    Effect.gen(function* () {
      const { fileSystem, checkout, elsewhere, write, host, media, check } = yield* setup();
      const file = yield* write(checkout, "one.png", PNG);
      const files = yield* check(["one.png"]);
      yield* fileSystem.remove(file);
      yield* fileSystem.symlink(yield* write(elsewhere, "secret.png", PNG), file);
      expect(yield* media.attach({ ref, media: files })).toMatchObject([{ status: "failed" }]);
      expect(host.uploads).toEqual([]);
      expect(host.edits).toEqual([]);
    }),
  );

  it.effect("sends media only to the project's own repositories", () =>
    Effect.gen(function* () {
      const { checkout, write, host, check } = yield* setup();
      yield* write(checkout, "one.png", PNG);
      for (const foreign of [
        { ...ref, repository: "someone/else" },
        { ...ref, host: "git.acme.internal" },
      ]) {
        expect(yield* check(["one.png"], foreign).pipe(Effect.flip)).toMatchObject({
          _tag: "PullRequestMediaRepositoryError",
          repository: foreign.repository,
        });
      }
      expect(host.opened).toEqual([]);
    }),
  );

  it.effect("needs one of the project's repositories to take media before a PR exists", () =>
    Effect.gen(function* () {
      const fork = {
        ...identity,
        origin: {
          canonicalKey: "github.com/me/shop",
          displayName: "me/shop",
          remoteUrl: "https://github.com/me/shop.git",
        },
      };
      const checkNew = (options: Parameters<typeof setup>[0]) =>
        Effect.gen(function* () {
          const { checkout, write, media, target } = yield* setup(options);
          yield* write(checkout, "one.png", PNG);
          return yield* media.check({ ...target, media: [{ path: "one.png", alt: "Shot" }] });
        });
      expect(yield* checkNew({ identity: fork, withoutStorage: ["acme/shop"] })).toHaveLength(1);
      const error = yield* checkNew({
        identity: fork,
        withoutStorage: ["acme/shop", "me/shop"],
      }).pipe(Effect.flip);
      expect(error.message).toContain("acme/shop has no media release.");
      expect(yield* checkNew({ identity: null }).pipe(Effect.flip)).toMatchObject({
        _tag: "PullRequestMediaRepositoryError",
      });
    }),
  );
});
