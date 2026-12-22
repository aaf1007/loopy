import { useAtomValue } from "@effect/atom-react";
import { threadRepositoryScopes } from "@t3tools/client-runtime/state/thread-repositories";
import type {
  EnvironmentId,
  ReviewDiffPreviewResult,
  ScopedThreadRef,
  VcsStatusResult,
} from "@t3tools/contracts";
import { resolveWorkspaceFilePath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { getRenderablePatch } from "~/lib/diffRendering";
import { useEnvironmentQuerySelector } from "~/state/query";
import { reviewEnvironment } from "~/state/review";
import { revisionedQuery } from "~/state/revisionedQuery";
import { environmentThreadDetails } from "~/state/threads";
import { vcsEnvironment } from "~/state/vcs";
import { useThreadRepositoryPins } from "~/threadRepositoryPinsStore";

import { carryLineMarks, diffLineMarks, type LineMarks } from "../diffs/lineMarks";
import { projectFileCacheKey } from "./fileContentRevision";

const NO_PREVIEW_ATOM = Atom.make(AsyncResult.initial<ReviewDiffPreviewResult, never>(false));
const NO_THREAD_ATOM: ReturnType<typeof environmentThreadDetails.quietThreadAtom> = Atom.make(null);

/** Undefined until Git status first answers; null when it names no commit. */
const headShaOf = (status: AsyncResult.AsyncResult<VcsStatusResult, unknown>) =>
  AsyncResult.isInitial(status)
    ? undefined
    : (Option.getOrNull(AsyncResult.value(status))?.headSha ?? null);

/** The deepest folder that holds `path`: `cwd`, or a repository inside it. */
function folderHolding(path: string, cwd: string, repositories: ReadonlyArray<string>) {
  return repositories.reduce(
    (deepest, folder) =>
      folder.length > deepest.length && workspaceRelativeFilePath(path, folder) !== null
        ? folder
        : deepest,
    cwd,
  );
}

/** An empty patch gives null too: it can mean Git ignores the file, where edits are not changes. */
function previewLineMarks(preview: ReviewDiffPreviewResult | null): LineMarks | null {
  const source = preview?.sources[0];
  if (!source || source.truncated) return null;
  const patch = getRenderablePatch(source.diff, "file-gutter");
  if (patch?.kind !== "files") return null;
  const file = patch.files.find((entry) => entry.type !== "deleted");
  return file ? diffLineMarks(file) : null;
}

/** What changed in an open file since HEAD, by line of `contents`. */
export function useGitLineMarks(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly threadRef: ScopedThreadRef;
  readonly isDraft: boolean;
  readonly contents: string;
  /** What the disk holds, which is what Git compares; null until it is read. */
  readonly savedContents: string | null;
  /** Undefined while a save is pending, which reads Git again when it lands. */
  readonly workspaceMutationId: string | null | undefined;
}): LineMarks | null {
  const { environmentId, cwd, relativePath, threadRef, contents, savedContents } = input;
  const path = resolveWorkspaceFilePath(relativePath, cwd);
  const pinned = useThreadRepositoryPins(threadRef);
  const repository = useAtomValue(
    savedContents === null || input.isDraft
      ? NO_THREAD_ATOM
      : environmentThreadDetails.quietThreadAtom(threadRef),
    (thread) =>
      folderHolding(path, cwd, [
        ...pinned.map((repository) => repository.repositoryPath),
        ...(thread ? threadRepositoryScopes(thread.projection).map((scope) => scope.cwd) : []),
      ]),
  );
  // Both inputs match the subscriptions the chat and its Git controls hold, so this shares them.
  const headSha = useEnvironmentQuerySelector(
    savedContents === null
      ? null
      : vcsEnvironment.status({
          environmentId,
          input: repository === cwd ? { cwd } : { cwd: repository, includeRemote: false },
        }),
    headShaOf,
  );
  const query =
    // Reading before HEAD is known would read the same file again once it is.
    savedContents === null || headSha === undefined
      ? NO_PREVIEW_ATOM
      : revisionedQuery(
          reviewEnvironment.diffPreview({
            environmentId,
            input: {
              cwd,
              sourceKind: "working-tree",
              file: {
                path,
                previousPath: null,
                sourceKind: "working-tree",
              },
            },
          }),
          input.workspaceMutationId,
          {
            detail: `${headSha ?? ""}\u0000${projectFileCacheKey(cwd, relativePath, savedContents)}`,
          },
        );
  const preview = Option.getOrNull(AsyncResult.value(useAtomValue(query)));
  // The marks number the lines Git read, so they stay with that text until the next answer.
  const [read, setRead] = useState<{
    preview: ReviewDiffPreviewResult | null;
    marks: LineMarks | null;
    text: string;
  }>({ preview: null, marks: null, text: "" });
  if (read.preview !== preview) {
    setRead({ preview, marks: previewLineMarks(preview), text: savedContents ?? "" });
  }
  return read.marks && carryLineMarks(read.marks, read.text, contents);
}
