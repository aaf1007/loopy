import { BotError, CheckoutRun, ProjectCheck, type TeamBrief } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { hash } from "./checkout/Checkout.ts";
import { makeRepository } from "./checkout/CheckoutWorkspace.ts";

const validSha = Schema.is(CheckoutRun.fields.baseSha);
const validPath = Schema.is(ProjectCheck.fields.path);
const invalid = () =>
  new BotError({ code: "invalid", message: "Choose a tracked source file from this project." });
const blocked =
  /(?:^|[./_\s-])(?:credentials?|secrets?|passwords?|tokens?|private[-_]?keys?|id_rsa|node_modules|vendor|dist|build)(?:[./_\s-]|$)/i;
const source =
  /\.(?:[cm]?[jt]sx?|rb|py|rs|go|java|swift|kt|kts|scala|cpp|c|h|cs|vue|svelte|html|css|scss|dart|php|sh|lua|sql|m|mm|md|txt)$/i;
function allowed(file: string) {
  return source.test(file) && !blocked.test(file) && validPath(file);
}
const words = (value: string) =>
  value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .match(/[\p{L}\p{N}]{3,}/gu) ?? [];
function suggest(paths: readonly string[], text: string) {
  const candidates = new Set(words(text));
  let best: string | undefined;
  let score = 0;
  for (const path of paths) {
    const stem = path.slice(0, path.lastIndexOf("."));
    const matches = words(stem).filter((word) => candidates.has(word)).length;
    if (matches > score) {
      score = matches;
      best = path;
    }
  }
  return best ?? (paths.length === 1 ? paths[0] : undefined);
}

const secret =
  /-----BEGIN [^\n]*PRIVATE KEY-----|(?:api[-_]?key|access[-_]?token|password|client[-_]?secret)["']?\s*[:=]\s*["'][^\s"']{8,}|(?:sk-[\w-]{24,}|gh[pousr]_[\w]{30,})/i;
export const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const { git, directory, locate } = yield* makeRepository(2 * 1024 * 1024);
  const read = Effect.fn("TeamSource.read")(function* (
    workspaceRoot: string,
    worktreePath: string | null,
    briefs: readonly TeamBrief[],
  ) {
    const { root, baseSha } = yield* locate(workspaceRoot);
    const cwd = worktreePath ?? workspaceRoot;
    const worktree = yield* directory(cwd);
    let revision = baseSha;
    if (cwd !== workspaceRoot) {
      const [top, common, head] = (yield* git(
        cwd,
        "rev-parse",
        "--path-format=absolute",
        "--show-toplevel",
        "--git-common-dir",
        "HEAD",
      )).split("\n");
      if (top !== cwd || common !== path.join(workspaceRoot, ".git") || !head || !validSha(head))
        return yield* invalid();
      revision = head;
    }
    const paths = briefs.some((brief) => !brief.file)
      ? (yield* git(cwd, "ls-tree", "-rz", "--name-only", revision)).split("\0").filter(allowed)
      : [];
    const files = yield* Effect.forEach(briefs, (brief) =>
      Effect.gen(function* () {
        const file = brief.file ?? suggest(paths, brief.text);
        if (!file || !allowed(file)) return yield* invalid();
        const tree = yield* git(cwd, "--literal-pathspecs", "ls-tree", "-z", revision, "--", file);
        const blob = /^100644 blob ([0-9a-f]+)\t/.exec(tree)?.[1];
        if (!blob || tree !== `100644 blob ${blob}\t${file}\0`) return yield* invalid();
        const size = Number(yield* git(cwd, "cat-file", "-s", blob));
        if (!Number.isSafeInteger(size) || size < 1 || size > 256 * 1024) return yield* invalid();
        const content = yield* git(cwd, "cat-file", "blob", blob);
        if (content.includes("\0") || secret.test(content) || !content.trim())
          return yield* invalid();
        const text = content.length <= 12000 ? content : content.slice(0, 11998) + "\n…";
        return { memberId: brief.member.id, file, text };
      }),
    );
    return { identity: hash(hash(root) + hash(worktree)), revision, files };
  }, Effect.mapError(invalid));
  return { read };
});
