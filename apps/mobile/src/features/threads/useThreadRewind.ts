import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { rewindFileRestore } from "@t3tools/client-runtime/state/thread-repositories";
import { findRevertCheckpoint } from "@t3tools/client-runtime/state/thread-rewind";
import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react-native";
import type { RefObject } from "react";

import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { assetEnvironment } from "../../state/assets";
import { appAtomRegistry } from "../../state/atom-registry";
import { filesystemEnvironment } from "../../state/filesystem";
import { setThreadComposerError } from "../../state/thread-composer-error";
import {
  rewindingThreadKeysAtom,
  type RewindableMessage,
  rewindThreadToMessage,
  threadRewindTurnCountsAtom,
} from "../../state/thread-rewind";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";

const NO_TURN_COUNTS_ATOM = Atom.make<ReadonlyMap<MessageId, number>>(new Map()).pipe(
  Atom.withLabel("mobile:thread-rewind-turn-counts:empty"),
);

export interface ThreadRewindControls {
  /** The messages the thread can go back to, with the turn count each one reverts to. */
  readonly turnCounts: ReadonlyMap<MessageId, number>;
  readonly disabled: boolean;
  readonly onEdit: (message: RewindableMessage) => void;
}

/** Editing from an earlier message: rewinds the thread and returns the message to the composer. */
export function useThreadRewind(input: {
  /** Null while the thread cannot be rewound here: no permission, provider support or composer. */
  readonly ref: ScopedThreadRef | null;
  readonly draftKey: string | null;
  readonly worktreePath: string | null;
  readonly connected: boolean;
  readonly environmentLabel: string | null;
  readonly busy: boolean;
  readonly composerEditorRef: RefObject<ComposerEditorHandle | null>;
}): { readonly rewinding: boolean; readonly controls: ThreadRewindControls | null } {
  const { ref, draftKey, worktreePath, connected, environmentLabel, composerEditorRef } = input;
  const navigation = useNavigation();
  const turnCounts = useAtomValue(
    ref === null ? NO_TURN_COUNTS_ATOM : threadRewindTurnCountsAtom(threadKey(ref)),
  );
  const rewindingKey = ref === null ? null : scopedThreadKey(ref.environmentId, ref.threadId);
  const rewinding = useAtomValue(
    rewindingThreadKeysAtom,
    (keys) => rewindingKey !== null && keys.has(rewindingKey),
  );
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  const readTaskFolder = useAtomQueryRunner(filesystemEnvironment.taskFolder, {
    reportFailure: false,
  });
  const revertCheckpoint = useAtomCommand(threadEnvironment.revertCheckpoint, {
    reportFailure: false,
  });

  const rewind = async (message: RewindableMessage, turnCount: number, restoreFiles: boolean) => {
    if (ref === null || draftKey === null) return;
    const rewound = await rewindThreadToMessage({
      ref,
      draftKey,
      message,
      turnCount,
      restoreFiles,
      createAssetUrl,
      revertCheckpoint,
    });
    // The editor stays read-only until the composer renders without the rewind.
    if (rewound && navigation.isFocused()) {
      requestAnimationFrame(() => composerEditorRef.current?.focus());
    }
  };

  const onEdit = async (message: RewindableMessage) => {
    const turnCount = turnCounts.get(message.id);
    if (ref === null || rewindingKey === null || turnCount === undefined) return;
    if (!connected && environmentLabel !== null) {
      setThreadComposerError(
        rewindingKey,
        m(
          msg("Reconnect {environment} before reverting checkpoints.", {
            environment: environmentLabel,
          }),
        ),
      );
      return;
    }
    const projection =
      appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref))?.projection ?? null;
    const checkpoint = findRevertCheckpoint(projection, turnCount);
    // Only a missing snapshot depends on the task folder: its repositories may still restore.
    const taskFolder =
      checkpoint?.status === "missing" && worktreePath !== null
        ? await readTaskFolder({ environmentId: ref.environmentId, input: { worktreePath } })
        : null;
    // The server refuses file restore outside an isolated worktree.
    const fileRestore =
      projection === null || worktreePath === null
        ? null
        : rewindFileRestore({
            projection,
            checkpoint,
            taskFolder: taskFolder?._tag === "Success" ? taskFolder.value.taskFolder : null,
          });
    Dialog.alert(
      m(msg("Edit from here?")),
      fileRestore === "repositories"
        ? m(
            msg(
              "Rewind chat to before this message. Your prompt and attachments return to the composer. “Revert repositories too” also undoes your own edits in this thread’s repository worktrees. Files in the project folder itself stay as they are.",
            ),
          )
        : fileRestore === "files"
          ? m(
              msg(
                "Rewind chat to before this message. Your prompt and attachments return to the composer. “Revert files too” also undoes your own edits.",
              ),
            )
          : m(
              msg(
                "Rewind chat to before this message. Your prompt and attachments return to the composer.",
              ),
            ),
      [
        { text: m(msg("Cancel")), style: "cancel" },
        // A native alert cannot show a disabled button.
        ...(fileRestore === null
          ? []
          : [
              {
                text:
                  fileRestore === "repositories"
                    ? m(msg("Revert repositories too"))
                    : m(msg("Revert files too")),
                style: "destructive" as const,
                onPress: () => void rewind(message, turnCount, true),
              },
            ]),
        {
          text: m(msg("Revert and keep changes")),
          onPress: () => void rewind(message, turnCount, false),
        },
      ],
    );
  };

  const available = ref !== null && draftKey !== null && turnCounts.size > 0;
  return {
    rewinding,
    controls: available
      ? {
          turnCounts,
          disabled: input.busy || rewinding,
          onEdit: (message) => void onEdit(message),
        }
      : null,
  };
}
