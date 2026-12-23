import type { StorageCleanupReport, WorktreeKeepWhen } from "@t3tools/contracts";
import type { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../../i18n/messages";
import { formatBytes } from "../../../lib/formatBytes";

const KEEP_WHEN = {
  "any-local-files": {
    label: msg("Any local files"),
    description: msg("Includes ignored files, except node_modules."),
  },
  "uncommitted-changes": {
    label: msg("Uncommitted changes"),
    description: msg("Keeps edits and untracked files. Deletes ignored files, including .env."),
  },
  "tracked-changes": {
    label: msg("Edited tracked files"),
    description: msg("Deletes untracked and ignored files, including .env."),
  },
} satisfies Record<WorktreeKeepWhen, { readonly label: string; readonly description: string }>;

/** Which local files protect a worktree, and which are deleted with it. */
export function keepWhenText(keepWhen: WorktreeKeepWhen, resolve: MessageResolver): string {
  const { label, description } = KEEP_WHEN[keepWhen];
  return `${resolve(label)}: ${resolve(description)}`;
}

export function lastCleanupReport(
  query: AsyncResult.AsyncResult<StorageCleanupReport | null, unknown>,
): StorageCleanupReport | null {
  return query._tag === "Success" ? query.value : null;
}

export function lastCleanupText(
  query: AsyncResult.AsyncResult<StorageCleanupReport | null, unknown>,
  resolve: MessageResolver,
  locale: string,
): string {
  const report = lastCleanupReport(query);
  if (report === null) {
    return resolve(
      query._tag === "Failure"
        ? msg("Could not load the last run.")
        : query.waiting
          ? msg("Loading last run…")
          : msg("Cleanup hasn't run yet."),
    );
  }
  const when = new Date(report.finishedAt).toLocaleString(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const bytes = formatBytes(report.bytesFreed);
  return report.counts.failed > 0
    ? resolve(
        msg(
          "{count, plural, one {Last run {when}. {bytes} recovered. {count} item couldn't be removed.} other {Last run {when}. {bytes} recovered. {count} items couldn't be removed.}}",
          { count: report.counts.failed, when, bytes },
        ),
      )
    : resolve(msg("Last run {when}. {bytes} recovered.", { when, bytes }));
}
