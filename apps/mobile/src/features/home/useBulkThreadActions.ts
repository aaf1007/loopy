import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentServerConfigsAtom } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { clearComposerDraft } from "../../state/use-composer-drafts";
import { refreshArchivedThreadsForEnvironment } from "../archive/useArchivedThreadSnapshots";
import { deselectThreads, keepThreadsSelected } from "./thread-selection";

export type BulkThreadAction =
  | { readonly type: "settle" | "unpin" | "regenerate-title" | "delete" }
  | { readonly type: "snooze"; readonly snoozedUntil: string };

const FAILURE_TITLES: Record<
  BulkThreadAction["type"],
  (counts: { failed: number; total: number }) => string
> = {
  settle: (counts) =>
    m(
      msg(
        "{total, plural, =1 {Could not settle thread} other {Could not settle {failed} of {total} threads}}",
        counts,
      ),
    ),
  snooze: (counts) =>
    m(
      msg(
        "{total, plural, =1 {Could not snooze thread} other {Could not snooze {failed} of {total} threads}}",
        counts,
      ),
    ),
  unpin: (counts) =>
    m(
      msg(
        "{total, plural, =1 {Could not unpin thread} other {Could not unpin {failed} of {total} threads}}",
        counts,
      ),
    ),
  "regenerate-title": (counts) =>
    m(
      msg(
        "{total, plural, =1 {Could not regenerate title} other {Could not regenerate {failed} of {total} titles}}",
        counts,
      ),
    ),
  delete: (counts) =>
    m(
      msg(
        "{total, plural, =1 {Could not delete thread} other {Could not delete {failed} of {total} threads}}",
        counts,
      ),
    ),
};

/** The threads each action would change. Snooze takes the whole selection or none of it, as on web. */
export function bulkThreadTargets(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: { readonly loadedEnvironmentIds: ReadonlySet<EnvironmentId>; readonly now: string },
): Record<BulkThreadAction["type"], ReadonlyArray<EnvironmentThreadShell>> {
  const loaded = threads.filter((thread) => options.loadedEnvironmentIds.has(thread.environmentId));
  return {
    settle: loaded.filter((thread) => thread.settledOverride !== "settled"),
    snooze:
      loaded.length === threads.length &&
      threads.every((thread) => canSnooze(thread, { now: options.now }))
        ? threads
        : [],
    unpin: loaded.filter((thread) => thread.pinnedAt != null),
    "regenerate-title": loaded.filter((thread) => thread.titleRegeneration == null),
    delete: threads,
  };
}

/**
 * Runs one action on several threads, with one question and at most one alert. The threads that
 * failed stay selected. Deleting leaves worktrees to the server's cleanup settings; it never asks.
 */
export function useBulkThreadActions() {
  const settle = useAtomCommand(threadEnvironment.settle, { reportFailure: false });
  const snooze = useAtomCommand(threadEnvironment.snooze, { reportFailure: false });
  const unpin = useAtomCommand(threadEnvironment.unpin, { reportFailure: false });
  const regenerateTitle = useAtomCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });

  /** Null when the thread changed, or why it did not. An interrupted request has no reason to show. */
  const send = async (
    action: BulkThreadAction,
    { environmentId, id: threadId }: EnvironmentThreadShell,
  ): Promise<{ readonly reason: string | null } | null> => {
    // Access can be revoked while the question is open or between requests.
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      return { reason: m(msg("This connection cannot change threads.")) };
    const key = scopedThreadKey(environmentId, threadId);
    if (action.type !== "regenerate-title")
      for (const kind of ["settle", "snooze", "pin"]) ThreadUndo.invalidate(kind, key);
    if (action.type === "regenerate-title") {
      const result = await regenerateTitle({ environmentId, input: { threadId } });
      if (result._tag === "Success")
        return result.value?.status === "failed"
          ? {
              reason: result.value.message ?? m(msg("The thread title could not be regenerated.")),
            }
          : null;
      return failureReason(result);
    }
    const result =
      action.type === "snooze"
        ? await snooze({
            environmentId,
            input: { threadId, snoozedUntil: action.snoozedUntil },
          })
        : await { settle, unpin, delete: deleteThread }[action.type]({
            environmentId,
            input: { threadId },
          });
    if (result._tag === "Failure") return failureReason(result);
    if (action.type === "delete") clearComposerDraft(key);
    return null;
  };

  const run = async (
    action: BulkThreadAction,
    selected: ReadonlySet<string>,
    targets: ReadonlyArray<EnvironmentThreadShell>,
  ) => {
    keepThreadsSelected(selected);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const finished = new Set(selected);
    const failures: { readonly reason: string | null }[] = [];
    const change = async (thread: EnvironmentThreadShell) => {
      const failure = await send(action, thread);
      if (failure === null) return;
      failures.push(failure);
      finished.delete(scopedThreadKey(thread.environmentId, thread.id));
    };
    if (action.type === "delete") {
      for (const thread of targets) await change(thread);
      for (const environmentId of new Set(targets.map((thread) => thread.environmentId)))
        refreshArchivedThreadsForEnvironment(environmentId);
    } else await Promise.all(targets.map(change));
    deselectThreads(finished);
    const reported = failures.flatMap(({ reason }) => (reason === null ? [] : [reason]));
    if (reported.length > 0)
      Dialog.alert(
        FAILURE_TITLES[action.type]({ failed: reported.length, total: targets.length }),
        reported[0],
      );
  };

  /** Resolves once every request has answered, or right away when the user cancels a delete. */
  return async (action: BulkThreadAction, selected: ReadonlySet<string>) => {
    // The list can hold older rows while an environment synchronizes, so read the current ones.
    const threads = appAtomRegistry
      .get(environmentThreadShells.threadShellsAtom)
      .filter((thread) => selected.has(scopedThreadKey(thread.environmentId, thread.id)));
    // A thread that cannot be snoozed any more is refused by its server, with the reason.
    const targets =
      action.type === "snooze"
        ? threads
        : bulkThreadTargets(threads, {
            loadedEnvironmentIds: new Set(appAtomRegistry.get(environmentServerConfigsAtom).keys()),
            now: new Date().toISOString(),
          })[action.type];
    if (action.type === "delete" && targets.length > 0) {
      const confirmed = await new Promise<boolean>((resolve) =>
        Dialog.confirm({
          title: m(
            msg("{count, plural, one {Delete {count} thread?} other {Delete {count} threads?}}", {
              count: targets.length,
            }),
          ),
          message: m(msg("This permanently clears conversation history for these threads.")),
          confirmText: m(msg("Delete", { $context: "verb, confirms deleting a thread" })),
          destructive: true,
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        }),
      );
      if (!confirmed) return;
    }
    await run(action, selected, targets);
  };
}

function failureReason(
  result: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
) {
  return {
    reason: isAtomCommandInterrupted(result)
      ? null
      : (thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred."))),
  };
}
