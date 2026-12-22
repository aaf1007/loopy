import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ReviewDiffPreviewResult } from "@t3tools/contracts";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import { getRenderablePatch } from "~/lib/diffRendering";
import { reviewEnvironment } from "~/state/review";
import { revisionedQuery } from "~/state/revisionedQuery";

import { carryLineMarks, diffLineMarks, type LineMarks } from "../diffs/lineMarks";
import { projectFileCacheKey } from "./fileContentRevision";

const NO_PREVIEW_ATOM = Atom.make(AsyncResult.initial<ReviewDiffPreviewResult, never>(false));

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
  readonly contents: string;
  /** What the disk holds, which is what Git compares; null until it is read. */
  readonly savedContents: string | null;
  /** Undefined while a save is pending, which reads Git again when it lands. */
  readonly workspaceMutationId: string | null | undefined;
}): LineMarks | null {
  const { environmentId, cwd, relativePath, contents, savedContents } = input;
  const query =
    savedContents === null
      ? NO_PREVIEW_ATOM
      : revisionedQuery(
          reviewEnvironment.diffPreview({
            environmentId,
            input: {
              cwd,
              sourceKind: "working-tree",
              file: {
                path: resolveWorkspaceFilePath(relativePath, cwd),
                previousPath: null,
                sourceKind: "working-tree",
              },
            },
          }),
          input.workspaceMutationId,
          { detail: projectFileCacheKey(cwd, relativePath, savedContents) },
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
