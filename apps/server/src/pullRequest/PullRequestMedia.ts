import type {
  OrchestrationProjectShell,
  OrchestrationV2ThreadShell,
  PullRequestRef,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { openMediaFile, readMediaFileHeader } from "../assets/MediaFile.ts";
import {
  browserScreenshotPrefix,
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { fileHeaderMimeType } from "../workspace/fileHeaderMimeType.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import * as PullRequestService from "./PullRequestService.ts";
import { ownPullRequestRepositories } from "./pullRequestSyncKey.ts";

const MIB = 1024 * 1024;
const MAX_BYTES = { image: 10 * MIB, video: 50 * MIB };
const HEADER_BYTES = 64;

interface MediaType {
  readonly kind: "image" | "video";
  readonly extension: string;
  readonly contentType: string;
}

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
// HEIC and AVIF stills share this container, so the brand decides.
const MP4_BRAND = /^(?:iso[m2-9]|mp4[12]|avc1|M4V[ HP]|dash|MSNV)$/;

/** Read from the content: an extension can put any file's bytes on a public page. */
function mediaTypeOf(header: Uint8Array): MediaType | undefined {
  const contentType = fileHeaderMimeType(header);
  const extension = contentType === undefined ? undefined : IMAGE_EXTENSIONS[contentType];
  if (contentType !== undefined && extension !== undefined) {
    return { kind: "image", extension, contentType };
  }
  const text = Array.from(header, (byte) => String.fromCharCode(byte)).join("");
  if (text.startsWith("\x1a\x45\xdf\xa3") && text.includes("webm")) {
    return { kind: "video", extension: "webm", contentType: "video/webm" };
  }
  if (text.slice(4, 8) !== "ftyp") return undefined;
  const brand = text.slice(8, 12);
  if (brand === "qt  ") return { kind: "video", extension: "mov", contentType: "video/quicktime" };
  return MP4_BRAND.test(brand)
    ? { kind: "video", extension: "mp4", contentType: "video/mp4" }
    : undefined;
}

export interface PullRequestMediaInput {
  readonly path: string;
  readonly alt: string;
  readonly caption?: string | undefined;
}

export interface CheckedMedia extends PullRequestMediaInput {
  readonly realPath: string;
}

export interface PullRequestMediaResult {
  readonly path: string;
  readonly status: "attached" | "already-attached" | "failed";
  readonly url?: string;
  readonly detail?: string;
}

export class PullRequestMediaFileError extends Schema.TaggedError<PullRequestMediaFileError>()(
  "PullRequestMediaFileError",
  {
    path: Schema.String,
    problem: Schema.Literals(["unreadable", "outside", "unsupported", "too-large"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.problem) {
      case "unreadable":
        return `Media file ${this.path} could not be read.`;
      case "outside":
        return `Media file ${this.path} is outside this thread's checkout, screenshots, and attachments. Copy it to an ignored folder in the checkout.`;
      case "unsupported":
        return `Media file ${this.path} is not a PNG, JPEG, GIF, WebP, MP4, MOV, or WebM file.`;
      case "too-large":
        return `Media file ${this.path} is too large. Images can be ${MAX_BYTES.image / MIB} MiB and recordings ${MAX_BYTES.video / MIB} MiB.`;
    }
  }
}

export class PullRequestMediaRepositoryError extends Schema.TaggedError<PullRequestMediaRepositoryError>()(
  "PullRequestMediaRepositoryError",
  { repository: Schema.optional(Schema.String) },
) {
  override get message(): string {
    return this.repository === undefined
      ? "This project has no recognised repository to keep media in. Leave the media out."
      : `Media goes only to this project's own repository, not ${this.repository}. Leave it out.`;
  }
}

export type PullRequestMediaError =
  | PullRequestMediaFileError
  | PullRequestMediaRepositoryError
  | PullRequestService.PullRequestError;

export class PullRequestMedia extends Context.Service<
  PullRequestMedia,
  {
    /**
     * Refuses files and repositories that cannot be used, before the caller changes anything.
     * Without `ref` the pull request does not exist yet, so one of the project's repositories
     * has to take media.
     */
    readonly check: (input: {
      readonly thread: Pick<OrchestrationV2ThreadShell, "id" | "worktreePath">;
      readonly project: Pick<
        OrchestrationProjectShell,
        "id" | "workspaceRoot" | "repositoryIdentity"
      >;
      readonly media: ReadonlyArray<PullRequestMediaInput>;
      readonly ref?: PullRequestRef;
    }) => Effect.Effect<ReadonlyArray<CheckedMedia>, PullRequestMediaError>;
    /**
     * Uploads the files and adds their links to the description in one edit, together with
     * `title` and `body` when given. A file that fails is reported and the rest still go in.
     */
    readonly attach: (input: {
      readonly ref: PullRequestRef;
      readonly media: ReadonlyArray<CheckedMedia>;
      readonly title?: string | undefined;
      readonly body?: string | undefined;
    }) => Effect.Effect<ReadonlyArray<PullRequestMediaResult>, PullRequestService.PullRequestError>;
  }
>()("t3/pullRequest/PullRequestMedia") {}

const plainText = (text: string) =>
  text.replace(/\s+/g, " ").replace(/[\\`*_~|<>&[\]]/g, String.raw`\$&`);

function markdownOf(media: PullRequestMediaInput, type: MediaType, url: string): string {
  // GitHub plays only its own uploads inline, so a recording is a link.
  const link = `${type.kind === "image" ? "!" : ""}[${plainText(media.alt)}](${url})`;
  return media.caption === undefined ? link : `${link}\n\n_${plainText(media.caption)}_`;
}

const make = Effect.gen(function* () {
  const pullRequests = yield* PullRequestService.PullRequestService;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const digest = yield* Digest.Digest;
  const edits = yield* KeyedLock.make<string>();

  const openChecked = Effect.fn("PullRequestMedia.openChecked")(function* (
    named: string,
    realPath: string,
  ) {
    const refuse = (problem: PullRequestMediaFileError["problem"], cause?: unknown) =>
      new PullRequestMediaFileError({
        path: named,
        problem,
        ...(cause === undefined ? {} : { cause }),
      });
    const unreadable = (cause: unknown) => refuse("unreadable", cause);
    const file = yield* openMediaFile(realPath).pipe(Effect.mapError(unreadable));
    // The caller may be sandboxed, and a second hard link could name a file it cannot read.
    if (file === null || file.info.nlink !== 1n) return yield* refuse("unreadable");
    const type = mediaTypeOf(
      yield* readMediaFileHeader(realPath, file, HEADER_BYTES).pipe(Effect.mapError(unreadable)),
    );
    if (type === undefined) return yield* refuse("unsupported");
    const size = Number(file.info.size);
    if (size > MAX_BYTES[type.kind]) return yield* refuse("too-large");
    const read = Effect.tryPromise({
      try: async () => {
        const bytes = new Uint8Array(size);
        let filled = 0;
        while (filled < size) {
          const { bytesRead } = await file.handle.read(bytes, filled, size - filled, filled);
          if (bytesRead === 0) break;
          filled += bytesRead;
        }
        return bytes.subarray(0, filled);
      },
      catch: unreadable,
    });
    return { type, read };
  });

  const checkFile = Effect.fn("PullRequestMedia.checkFile")(function* (
    media: PullRequestMediaInput,
    thread: Pick<OrchestrationV2ThreadShell, "id">,
    checkout: string,
  ) {
    const refuse = (problem: PullRequestMediaFileError["problem"]) =>
      new PullRequestMediaFileError({ path: media.path, problem });
    const requested = path.resolve(checkout, media.path);
    if (isNetworkPath(media.path)) return yield* refuse("outside");
    const realPath = yield* fileSystem
      .realPath(requested)
      .pipe(Effect.mapError(() => refuse("unreadable")));
    const within = (root: string) =>
      fileSystem.realPath(root).pipe(
        Effect.map((realRoot) => isWithinRoot(path, realPath, realRoot)),
        Effect.orElseSucceed(() => false),
      );
    // Asked first: a checkout can hold the server's own state, with other threads' attachments.
    if (yield* within(config.attachmentsDir)) {
      const owner = parseThreadSegmentFromAttachmentId(path.parse(realPath).name);
      if (!owner || owner !== toSafeThreadAttachmentSegment(thread.id)) {
        return yield* refuse("outside");
      }
    } else if (yield* within(config.browserArtifactsDir)) {
      if (!path.basename(realPath).startsWith(browserScreenshotPrefix(thread.id))) {
        return yield* refuse("outside");
      }
    } else if (!(yield* within(checkout))) {
      return yield* refuse("outside");
    }
    yield* Effect.scoped(openChecked(media.path, realPath));
    return { ...media, realPath } satisfies CheckedMedia;
  });

  const check: PullRequestMedia["Service"]["check"] = Effect.fn("PullRequestMedia.check")(
    function* ({ thread, project, media, ref }) {
      const own = ownPullRequestRepositories(project.repositoryIdentity).map(({ key }) => key);
      const [first, ...rest] =
        ref === undefined
          ? own
          : own.filter(
              ({ host, repository }) =>
                host === ref.host?.toLowerCase() && repository === ref.repository.toLowerCase(),
            );
      if (first === undefined) {
        return yield* new PullRequestMediaRepositoryError(
          ref === undefined ? {} : { repository: ref.repository },
        );
      }
      const checked = yield* Effect.forEach(media, (item) =>
        checkFile(item, thread, thread.worktreePath ?? project.workspaceRoot),
      );
      const opens = (repository: typeof first) =>
        pullRequests.openMedia({ projectId: project.id, ...repository });
      yield* rest.reduce(
        (tried, repository) =>
          tried.pipe(Effect.catch((error) => opens(repository).pipe(Effect.mapError(() => error)))),
        opens(first),
      );
      return checked;
    },
  );

  const attach: PullRequestMedia["Service"]["attach"] = Effect.fn("PullRequestMedia.attach")(
    function* ({ ref, media, title, body }) {
      const store = yield* pullRequests.openMedia(ref);
      // One at a time: a recording is held in memory while it is sent.
      const uploads = yield* Effect.forEach(media, (item) =>
        Effect.scoped(
          Effect.gen(function* () {
            const { type, read } = yield* openChecked(item.path, item.realPath);
            const bytes = yield* read;
            const sha256 = Hex.encode(yield* digest.digest(Digest.sha256, bytes));
            const url = yield* store.put({ ...type, number: ref.number, bytes, sha256 });
            return { path: item.path, url, markdown: markdownOf(item, type, url) };
          }),
        ).pipe(Effect.catch((error) => Effect.succeed({ path: item.path, detail: error.message }))),
      );
      const edited = title !== undefined || body !== undefined;
      return yield* edits.withLock(
        `${ref.host}/${ref.repository}#${ref.number}`.toLowerCase(),
        Effect.gen(function* () {
          const before =
            body ??
            (uploads.some((upload) => "url" in upload) ? yield* pullRequests.currentBody(ref) : "");
          let after = before;
          const results = uploads.map((upload): PullRequestMediaResult => {
            if (!("url" in upload)) return { ...upload, status: "failed" };
            const { path, url, markdown } = upload;
            if (after.includes(url)) return { path, status: "already-attached", url };
            after += `${after === "" ? "" : "\n\n"}${markdown}`;
            return { path, status: "attached", url };
          });
          if (edited || after !== before) {
            yield* pullRequests.update({
              ...ref,
              ...(title === undefined ? {} : { title }),
              ...(body === undefined && after === before ? {} : { body: after }),
            });
          }
          return results;
        }),
      );
    },
  );

  return PullRequestMedia.of({ check, attach });
});

export const layer = Layer.effect(PullRequestMedia, make);
