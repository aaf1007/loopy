import { expect, it } from "@effect/vitest";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as GitHubAppSignIn from "./GitHubAppSignIn.ts";
import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubQuota from "./GitHubQuota.ts";
import * as GitHubReleaseMedia from "./gitHubReleaseMedia.ts";
import * as GitHubRest from "./GitHubRest.ts";

const RELEASE = {
  id: 7,
  tag_name: "pr-assets",
  html_url: "https://github.com/Acme/Shop/releases/tag/pr-assets",
  draft: false,
  prerelease: true,
  immutable: false,
};
const SHA = "ab".repeat(32);
const NAME = `pr12-${SHA}.png`;
const LINK = `https://github.com/Acme/Shop/releases/download/pr-assets/${NAME}`;
const FILE = {
  number: 12,
  bytes: Uint8Array.from([0x89, 0x50, 0x00, 0xff]),
  sha256: SHA,
  extension: "png",
  contentType: "image/png",
};

interface StoredAsset {
  readonly id: number;
  readonly name: string;
  readonly state: string;
  readonly size: number;
  readonly digest?: string | null;
}

const asset = (id: number, name = `other-${id}.png`): StoredAsset => ({
  id,
  name,
  state: "uploaded",
  size: 1,
  digest: null,
});
const stored: StoredAsset = { ...asset(900, NAME), size: 4, digest: `sha256:${SHA}` };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Acme/Shop's release, holding `assets` as GitHub would page and change them. */
function fakeGitHub(
  options: {
    readonly release?: Partial<typeof RELEASE> | null;
    readonly assets?: ReadonlyArray<StoredAsset>;
    readonly upload?: (assets: Array<StoredAsset>, token: string) => Response | undefined;
    readonly signedInToApp?: boolean;
  } = {},
) {
  const assets = [...(options.assets ?? [])];
  const requests: Array<string> = [];
  const uploads: Array<{
    readonly bytes: Uint8Array;
    readonly contentType: string | undefined;
    readonly authorization: string | undefined;
  }> = [];
  const http = HttpClient.make((request, url) =>
    Effect.sync(() => {
      requests.push(`${request.method} ${url.href}`);
      const respond = () => {
        if (request.method === "DELETE") {
          const id = Number(url.pathname.split("/").at(-1));
          assets.splice(
            assets.findIndex((held) => held.id === id),
            1,
          );
          return new Response(null, { status: 204 });
        }
        if (request.method === "POST") {
          const { body } = request;
          if (body._tag !== "Uint8Array") throw new Error(`Uploaded as ${body._tag}`);
          const { authorization } = request.headers;
          uploads.push({ bytes: body.body, contentType: body.contentType, authorization });
          const refusal = options.upload?.(assets, authorization ?? "");
          if (refusal !== undefined) return refusal;
          const name = url.searchParams.get("name")!;
          const added = { ...asset(901, name), size: body.body.byteLength };
          assets.push(added);
          return json(added, 201);
        }
        if (url.pathname.endsWith("/releases/tags/pr-assets")) {
          return options.release === null
            ? json({ message: "Not Found" }, 404)
            : json({ ...RELEASE, ...options.release });
        }
        const page = Number(url.searchParams.get("page"));
        const size = Number(url.searchParams.get("per_page"));
        return json(assets.slice((page - 1) * size, page * size));
      };
      return HttpClientResponse.fromWeb(request, respond());
    }),
  );
  const layer = GitHubRest.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(HttpClient.HttpClient, http),
        Layer.mock(GitHubAppSignIn.GitHubAppSignIn)({
          enabled: options.signedInToApp === true,
          token: () =>
            Effect.succeed(options.signedInToApp ? Option.some("app-token") : Option.none()),
        }),
        Layer.mock(GitHubCredentials.GitHubCredentials)({
          get: (host) =>
            Effect.succeed({
              host,
              token: Redacted.make("own-token"),
              source: "gh",
              fingerprint: "own",
            }),
          saved: () => Effect.succeedNone,
          fingerprint: () => Effect.succeed("app"),
        }),
      ),
    ),
    Layer.provideMerge(GitHubQuota.layer),
    Layer.provideMerge(SourceControlRateLimit.layer),
  );
  const open = GitHubReleaseMedia.make.pipe(
    Effect.flatMap((openMedia) => openMedia({ host: "github.com", repository: "acme/shop" })),
    Effect.provide(layer),
  );
  return { open, requests, uploads, assets };
}

it.effect("uploads the exact bytes to github.com's upload host and links the stored file", () =>
  Effect.gen(function* () {
    const github = fakeGitHub();
    const store = yield* github.open;
    expect(github.requests).toEqual([
      "GET https://api.github.com/repos/acme/shop/releases/tags/pr-assets",
    ]);
    expect(yield* store.put(FILE)).toBe(LINK);
    expect(github.requests.at(-1)).toBe(
      `POST https://uploads.github.com/repos/acme/shop/releases/7/assets?name=${NAME}`,
    );
    expect(github.uploads).toEqual([
      { bytes: FILE.bytes, contentType: "image/png", authorization: "Bearer own-token" },
    ]);
    expect(yield* store.put(FILE)).toBe(LINK);
    expect(github.uploads).toHaveLength(1);
  }),
);

it.effect("finds an earlier upload past the first 100 files instead of sending it again", () =>
  Effect.gen(function* () {
    const others = Array.from({ length: 130 }, (_, index) => asset(index + 1));
    const github = fakeGitHub({ assets: [...others, stored] });
    const store = yield* github.open;
    expect(yield* store.put(FILE)).toBe(LINK);
    expect(github.uploads).toEqual([]);
    expect(github.requests.filter((request) => request.includes("page="))).toHaveLength(2);
  }),
);

it.effect("uses the copy another call stored after the files were listed", () =>
  Effect.gen(function* () {
    const github = fakeGitHub({
      upload: (assets) => {
        assets.push(stored);
        return json({ message: "Validation Failed", errors: [{ code: "already_exists" }] }, 422);
      },
    });
    const store = yield* github.open;
    expect(yield* store.put(FILE)).toBe(LINK);
  }),
);

it.effect("clears only its own half-finished upload, then sends the file again", () =>
  Effect.gen(function* () {
    let attempts = 0;
    const github = fakeGitHub({
      assets: [asset(1)],
      upload: (assets) => {
        attempts += 1;
        if (attempts > 1) return undefined;
        assets.push({ ...asset(55, NAME), state: "starter", size: 0 });
        return json({ message: "Bad Gateway" }, 502);
      },
    });
    const error = yield* (yield* github.open).put(FILE).pipe(Effect.flip);
    expect(error).toMatchObject({ _tag: "GitHubApiResponseError", status: 502 });

    expect(yield* (yield* github.open).put(FILE)).toBe(LINK);
    expect(github.requests.filter((request) => request.startsWith("DELETE"))).toEqual([
      "DELETE https://api.github.com/repos/acme/shop/releases/assets/55",
    ]);
    expect(github.assets.map(({ name }) => name)).toEqual(["other-1.png", NAME]);
  }),
);

it.effect("leaves a nonempty unfinished file alone", () =>
  Effect.gen(function* () {
    const github = fakeGitHub({ assets: [{ ...stored, state: "starter" }] });
    const error = yield* (yield* github.open).put(FILE).pipe(Effect.flip);
    expect(error).toMatchObject({ problem: "mismatch" });
    expect(github.requests.some((request) => request.startsWith("DELETE"))).toBe(false);
    expect(github.uploads).toEqual([]);
  }),
);

it.effect("sends the file with the user's own credential when the app may not write", () =>
  Effect.gen(function* () {
    const github = fakeGitHub({
      signedInToApp: true,
      upload: (_, authorization) =>
        authorization === "Bearer app-token"
          ? json({ message: "Resource not accessible by integration" }, 403)
          : undefined,
    });
    const store = yield* github.open;
    expect(yield* store.put(FILE)).toBe(LINK);
    expect(github.uploads.map(({ authorization }) => authorization)).toEqual([
      "Bearer app-token",
      "Bearer own-token",
    ]);
    expect(github.uploads[1]!.bytes).toEqual(FILE.bytes);
  }),
);

it.effect.each([
  ["missing", null, "no published prerelease tagged pr-assets"],
  ["an ordinary release", { prerelease: false }, "not a published prerelease"],
  ["a draft", { draft: true }, "not a published prerelease"],
  ["immutable", { immutable: true }, "is immutable"],
  [
    "in the repository's new home",
    { html_url: "https://github.com/acme/store/releases/tag/pr-assets" },
    "a different repository than acme/shop",
  ],
] as const)("sends nothing when the release is %s", ([, release, message]) =>
  Effect.gen(function* () {
    const github = fakeGitHub({ release });
    const error = yield* github.open.pipe(Effect.flip);
    expect(error.message).toContain(message);
    expect(github.requests).toHaveLength(1);
  }),
);

it.effect("reports a full release, refused access, and a different file under the name", () =>
  Effect.gen(function* () {
    const problem = (options: Parameters<typeof fakeGitHub>[0]) =>
      fakeGitHub(options).open.pipe(
        Effect.flatMap((store) => store.put(FILE)),
        Effect.flip,
      );
    expect(
      yield* problem({ assets: Array.from({ length: 1_000 }, (_, index) => asset(index + 1)) }),
    ).toMatchObject({ problem: "full" });
    expect(
      yield* problem({ upload: () => json({ message: "Must have push access" }, 403) }),
    ).toMatchObject({ problem: "no-write-access" });
    expect(yield* problem({ assets: [{ ...stored, size: 3 }] })).toMatchObject({
      problem: "mismatch",
    });
    expect(
      yield* problem({ assets: [{ ...stored, digest: `sha256:${"cd".repeat(32)}` }] }),
    ).toMatchObject({ problem: "mismatch" });
  }),
);

it("serves github.com only", () => {
  expect(GitHubReleaseMedia.servesHost("GitHub.com")).toBe(true);
  expect(GitHubReleaseMedia.servesHost("acme.ghe.com")).toBe(false);
  expect(GitHubReleaseMedia.servesHost("git.acme.internal")).toBe(false);
});
