import type { ProviderMediaUpload } from "@t3tools/source-control-core/server/PullRequestProvider";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";

/**
 * Publishing this prerelease is how a repository opts in to media uploads. GitHub has no API for the
 * attachments its own editor uploads, and creating a tag or release here would publish on the
 * repository's behalf, so a missing one is reported instead.
 */
const MEDIA_TAG = "pr-assets";
const ASSETS_PER_PAGE = 100;
/** GitHub's limit for one release. */
const MAX_RELEASE_ASSETS = 1_000;
const UPLOAD_TIMEOUT = "3 minutes";

const releaseProblems = {
  missing: (repository: string) =>
    `${repository} has no published prerelease tagged ${MEDIA_TAG} that this account can see. Media is stored there and it is never created automatically: ask the user to publish one, or leave the media out.`,
  "not-prerelease": (repository: string) =>
    `The ${MEDIA_TAG} release in ${repository} is not a published prerelease, so nothing was uploaded to it.`,
  immutable: (repository: string) =>
    `The ${MEDIA_TAG} release in ${repository} is immutable, so GitHub accepts no more files there.`,
  "other-repository": (repository: string) =>
    `GitHub answered for a different repository than ${repository}. If it was renamed, update this checkout's remote.`,
  full: (repository: string) =>
    `The ${MEDIA_TAG} release in ${repository} holds GitHub's limit of ${MAX_RELEASE_ASSETS} files. Delete old ones first.`,
  "no-write-access": (repository: string) =>
    `GitHub refused the upload. The signed-in account needs write access to ${repository}.`,
  mismatch: () =>
    `GitHub holds a different or incomplete file under this file's name in the ${MEDIA_TAG} release.`,
  unreadable: () => `GitHub's answer about the ${MEDIA_TAG} release could not be read.`,
} satisfies Record<string, (repository: string) => string>;

export class GitHubReleaseMediaError extends Schema.TaggedError<GitHubReleaseMediaError>()(
  "GitHubReleaseMediaError",
  {
    repository: Schema.String,
    problem: Schema.Literals([
      "missing",
      "not-prerelease",
      "immutable",
      "other-repository",
      "full",
      "no-write-access",
      "mismatch",
      "unreadable",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return releaseProblems[this.problem](this.repository);
  }
}

const Release = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.Int,
    tag_name: Schema.String,
    html_url: Schema.String,
    draft: Schema.Boolean,
    prerelease: Schema.Boolean,
    immutable: Schema.optional(Schema.Boolean),
  }),
);
const Asset = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  state: Schema.String,
  size: Schema.Int,
  digest: Schema.optional(Schema.NullOr(Schema.String)),
});
type Asset = typeof Asset.Type;
const decodeRelease = Schema.decodeEffect(Release);
const decodeAsset = Schema.decodeEffect(Schema.fromJsonString(Asset));
const decodeAssets = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Asset)));

export const servesHost = (host: string) => host.trim().toLowerCase() === "github.com";

export const make = Effect.gen(function* () {
  const api = yield* GitHubRest.GitHubRest;

  /** Checks the repository's media release, before anything is uploaded. */
  return Effect.fn("GitHubReleaseMedia.open")(function* (input: {
    readonly host: string;
    readonly repository: string;
  }) {
    const { host, repository } = input;
    const problem = (name: keyof typeof releaseProblems, cause?: unknown) =>
      new GitHubReleaseMediaError({
        repository,
        problem: name,
        ...(cause === undefined ? {} : { cause }),
      });
    const unreadable = (cause: unknown) => problem("unreadable", cause);
    const releases = `repos/${repository.split("/").map(encodeURIComponent).join("/")}/releases`;

    const release = yield* api
      .rest({ host, operation: "readMediaRelease", path: `${releases}/tags/${MEDIA_TAG}` })
      .pipe(
        Effect.catchTags({
          GitHubApiNotFoundError: (error) => Effect.fail(problem("missing", error)),
        }),
        Effect.flatMap((response) =>
          decodeRelease(response.body).pipe(Effect.mapError(unreadable)),
        ),
      );
    // A renamed repository answers from its new home; its links and access are not the ones asked for.
    const home = `https://github.com/${repository}/releases/`.toLowerCase();
    if (!release.html_url.toLowerCase().startsWith(home)) return yield* problem("other-repository");
    if (release.tag_name !== MEDIA_TAG || release.draft || !release.prerelease) {
      return yield* problem("not-prerelease");
    }
    if (release.immutable === true) return yield* problem("immutable");
    // GitHub's own spelling of the repository, so every caller builds the same link for a file.
    const downloads = `${release.html_url.slice(0, home.length)}download/${MEDIA_TAG}`;

    const listAssets = Effect.fn("GitHubReleaseMedia.listAssets")(function* () {
      const assets = new Map<string, Asset>();
      for (let page = 1; page <= MAX_RELEASE_ASSETS / ASSETS_PER_PAGE; page += 1) {
        const response = yield* api.rest({
          host,
          operation: "listMediaAssets",
          path: `${releases}/${release.id}/assets?per_page=${ASSETS_PER_PAGE}&page=${page}`,
        });
        const found = yield* decodeAssets(response.body).pipe(Effect.mapError(unreadable));
        for (const asset of found) assets.set(asset.name, asset);
        if (found.length < ASSETS_PER_PAGE) break;
      }
      return assets;
    });
    let listed: Map<string, Asset> | undefined;

    const afterRefusedUpload = Effect.fn("GitHubReleaseMedia.afterRefusedUpload")(function* (
      name: string,
      error: GitHubRequestPolicy.GitHubApiResponseError,
    ) {
      if (error.status === 403) return yield* problem("no-write-access", error);
      if (error.status !== 422) return yield* error;
      // The name is taken: another call may have stored this same file since the listing.
      listed = yield* listAssets();
      const stored = listed.get(name);
      return stored?.state === "uploaded" ? stored : yield* error;
    });

    const put = Effect.fn("GitHubReleaseMedia.put")(function* (file: ProviderMediaUpload) {
      const assets = (listed ??= yield* listAssets());
      const name = `pr${file.number}-${file.sha256}.${file.extension}`;
      const link = `${downloads}/${name}`;
      const linkTo = (asset: Asset | undefined) =>
        asset?.name === name &&
        asset.state === "uploaded" &&
        asset.size === file.bytes.byteLength &&
        (asset.digest == null || asset.digest === `sha256:${file.sha256}`)
          ? Effect.succeed(link)
          : Effect.fail(problem("mismatch"));

      const held = assets.get(name);
      if (held?.state === "uploaded") return yield* linkTo(held);
      // A failed upload can leave an empty `starter` asset, which GitHub says is safe to delete and
      // which blocks the name until then. The name is this file's own, so nothing else is removed.
      if (held?.state === "starter") {
        if (held.size !== 0) return yield* problem("mismatch");
        yield* api
          .rest({
            host,
            operation: "deleteFailedMediaUpload",
            method: "DELETE",
            path: `${releases}/assets/${held.id}`,
          })
          .pipe(Effect.catchTags({ GitHubApiNotFoundError: () => Effect.void }));
        assets.delete(name);
      }
      if (assets.size >= MAX_RELEASE_ASSETS) return yield* problem("full");

      const uploaded = yield* api
        .rest({
          host,
          operation: "uploadMediaAsset",
          method: "POST",
          path: `${releases}/${release.id}/assets?name=${encodeURIComponent(name)}`,
          upload: { bytes: file.bytes, contentType: file.contentType },
          timeout: UPLOAD_TIMEOUT,
        })
        .pipe(
          Effect.flatMap((response) =>
            decodeAsset(response.body).pipe(Effect.mapError(unreadable)),
          ),
          Effect.catchTags({
            GitHubApiNotFoundError: (error) => Effect.fail(problem("no-write-access", error)),
            GitHubApiResponseError: (error) => afterRefusedUpload(name, error),
          }),
        );
      listed.set(name, uploaded);
      return yield* linkTo(uploaded);
    });

    return { put };
  });
});
