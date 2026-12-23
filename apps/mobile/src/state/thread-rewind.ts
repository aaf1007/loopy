import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { recallComposerMessageWithContext } from "@t3tools/client-runtime/composer-recall";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { parseThreadKey } from "@t3tools/client-runtime/state/entities";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  deriveThreadActivityRun,
  deriveThreadRuntime,
} from "@t3tools/client-runtime/state/thread-execution";
import {
  deriveThreadRewindTurnCounts,
  findRevertCheckpoint,
  isThreadRewindTimeoutError,
  waitForThreadRewind,
} from "@t3tools/client-runtime/state/thread-rewind";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  type AssetCreateUrlInput,
  type AssetCreateUrlResult,
  AuthOrchestrationOperateScope,
  type ChatAttachment,
  type ChatFileAttachment,
  type ChatImageAttachment,
  type CheckpointId,
  type CheckpointScopeId,
  CommandId,
  type EnvironmentId,
  type MessageId,
  type OrchestrationMessageContext,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { msg } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { m } from "../i18n/messages";
import { downloadAttachmentForPreview } from "../lib/attachmentDownload";
import { referencedComposerContext, uploadedComposerContext } from "../lib/composerContext";
import {
  composerStripAttachments,
  createRestoredComposerAttachment,
  type DraftComposerAttachment,
  removePersistedComposerAttachmentFile,
} from "../lib/composerImages";
import { scopedThreadKey } from "../lib/scopedEntities";
import { threadFeedRunIsUnsettled } from "../lib/threadActivity";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { hasComposerDraftOperation } from "./composerDraftOperations";
import { environmentSession, readEnvironmentScope } from "./session";
import { clearThreadComposerError, setThreadComposerError } from "./thread-composer-error";
import { threadOutboxManager } from "./thread-outbox";
import { shouldRetryThreadOutboxDelivery } from "./thread-outbox-model";
import { environmentThreadDetails } from "./threads";
import {
  appendComposerDraftAttachments,
  appendComposerDraftText,
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
  setComposerDraftContext,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";

const ATTACHMENT_DOWNLOAD_TIMEOUT_MS = 30_000;

export interface RewindableMessage {
  readonly id: MessageId;
  readonly text: string;
  readonly context?: OrchestrationMessageContext | undefined;
  readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
}

export const rewindingThreadKeysAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:rewinding-thread-keys"),
);

const NO_TURN_COUNTS: ReadonlyMap<MessageId, number> = new Map();

/** Follows the quiet thread and keeps its value while the targets hold, so streaming moves no row. */
export const threadRewindTurnCountsAtom = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  let previous = NO_TURN_COUNTS;
  return Atom.make((get) => {
    const thread = get(environmentThreadDetails.quietThreadAtom(ref));
    const run = thread === null ? null : deriveThreadActivityRun(thread.projection);
    const next =
      thread === null
        ? NO_TURN_COUNTS
        : deriveThreadRewindTurnCounts({
            projection: thread.projection,
            hasMoreHistory: get(environmentThreadDetails.historyAtom(ref)).hasMoreHistory,
            unsettledRunId: threadFeedRunIsUnsettled(run) ? run.runId : null,
          });
    if (
      next.size !== previous.size ||
      [...next].some(([messageId, turnCount]) => previous.get(messageId) !== turnCount)
    ) {
      previous = next;
    }
    return previous;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`mobile:thread-rewind-turn-counts:${key}`));
});

type CreateAssetUrl = (value: {
  readonly environmentId: EnvironmentId;
  readonly input: AssetCreateUrlInput;
}) => Promise<AtomCommandResult<AssetCreateUrlResult, unknown>>;

type RevertCheckpoint = (value: {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly commandId: CommandId;
    readonly threadId: ThreadId;
    readonly turnCount: number;
    readonly restoreFiles: boolean;
    readonly checkpointId?: CheckpointId;
    readonly scopeId?: CheckpointScopeId;
  };
}) => Promise<AtomCommandResult<unknown, unknown>>;

function readProjection(ref: ScopedThreadRef) {
  return Option.getOrNull(appAtomRegistry.get(environmentThreadDetails.stateAtom(ref)).data);
}

function isRestorable(
  attachment: ChatAttachment,
): attachment is ChatImageAttachment | ChatFileAttachment {
  return attachment.type === "image" || attachment.type === "file";
}

async function restoreAttachment(input: {
  readonly attachment: ChatAttachment;
  readonly environmentId: EnvironmentId;
  readonly httpBaseUrl: string;
  readonly createAssetUrl: CreateAssetUrl;
}): Promise<DraftComposerAttachment> {
  const { attachment } = input;
  if (!isRestorable(attachment)) {
    throw new Error(m(msg("This message has an attachment that cannot be restored.")));
  }
  const result = await input.createAssetUrl({
    environmentId: input.environmentId,
    input: {
      resource: {
        _tag: "attachment",
        attachmentId: attachment.id,
        fileName: attachment.name,
        mimeType: attachment.mimeType,
      },
    },
  });
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  const url = resolveAssetUrl(input.httpBaseUrl, result.value.relativeUrl);
  if (url === null) throw new Error(m(msg("The environment returned an invalid attachment URL.")));
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), ATTACHMENT_DOWNLOAD_TIMEOUT_MS);
  try {
    const cached = await downloadAttachmentForPreview({ url, attachment, signal: timeout.signal });
    if (cached === null) {
      throw new Error(m(msg("Could not restore attachment: {name}", { name: attachment.name })));
    }
    try {
      return await createRestoredComposerAttachment({ uri: cached.uri, attachment });
    } finally {
      cached.dispose();
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Downloads every attachment into composer files, or keeps none of them. */
async function restoreAttachments(
  message: RewindableMessage,
  input: Omit<Parameters<typeof restoreAttachment>[0], "attachment">,
): Promise<ReadonlyArray<DraftComposerAttachment>> {
  const results = await Promise.allSettled(
    (message.attachments ?? []).map((attachment) => restoreAttachment({ ...input, attachment })),
  );
  const restored = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  const failure = results.find((result) => result.status === "rejected");
  if (failure) {
    await discardAttachments(restored);
    throw failure.reason;
  }
  return restored;
}

async function discardAttachments(attachments: ReadonlyArray<DraftComposerAttachment>) {
  await Promise.all(
    attachments.flatMap(({ fileUri }) =>
      fileUri === undefined ? [] : [removePersistedComposerAttachmentFile(fileUri)],
    ),
  );
}

/** The current draft stays first; every write here is synchronous, so nothing lands in between. */
function restoreMessageToDraft(
  draftKey: string,
  message: RewindableMessage,
  attachments: ReadonlyArray<DraftComposerAttachment>,
): void {
  const { prompt, records: recalled } = recallComposerMessageWithContext(message);
  const draft = getComposerDraftSnapshot(draftKey);
  if (prompt.length > 0) {
    appendComposerDraftText(draftKey, draft.text.length > 0 ? `\n\n${prompt}` : prompt);
    // An annotation shows its screenshot through that image's own record.
    const rebound = uploadedComposerContext(
      message.context,
      message.attachments ?? [],
      attachments,
    )?.records.filter((record) => "attachmentId" in record);
    const records =
      referencedComposerContext(prompt, { version: 1, records: [...recalled, ...(rebound ?? [])] })
        ?.records ?? [];
    if (records.length > 0) {
      const restoredIds = new Set<string>(records.map((record) => record.contextId));
      setComposerDraftContext(draftKey, {
        version: 1,
        records: [
          ...(draft.context?.records ?? []).filter((record) => !restoredIds.has(record.contextId)),
          ...records,
        ],
      });
    }
  }
  const media = composerStripAttachments(attachments, () => undefined);
  appendComposerDraftAttachments(draftKey, media, { restore: true });
  const end = () => {
    const { text } = getComposerDraftSnapshot(draftKey);
    return { text, start: text.length, end: text.length };
  };
  // The composer shows other files only as chips in the text.
  appendComposerDraftAttachments(
    draftKey,
    attachments.filter((attachment) => !media.includes(attachment)),
    { restore: true, appendReference: true, insertion: end() },
  );
  const caret = end();
  rememberComposerDraftSelection(draftKey, caret.text, caret);
}

/**
 * Reverts the thread to before `message` and puts that message's text, context and attachments
 * back in the draft. Reads the thread live, because the confirmation can stay open while it moves.
 * A refused rewind leaves the draft untouched. One that was never confirmed may still have removed
 * the message, so it fills the draft too. Both show the error; resolves whether it rewound.
 */
export async function rewindThreadToMessage(input: {
  readonly ref: ScopedThreadRef;
  readonly draftKey: string;
  readonly message: RewindableMessage;
  readonly turnCount: number;
  readonly restoreFiles: boolean;
  readonly createAssetUrl: CreateAssetUrl;
  readonly revertCheckpoint: RevertCheckpoint;
}): Promise<boolean> {
  const { ref, draftKey, message, turnCount } = input;
  const { environmentId, threadId } = ref;
  const threadKey = scopedThreadKey(environmentId, threadId);
  if (
    appAtomRegistry.get(rewindingThreadKeysAtom).has(threadKey) ||
    !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
  ) {
    return false;
  }
  const setRewinding = (rewinding: boolean) => {
    const keys = new Set(appAtomRegistry.get(rewindingThreadKeysAtom));
    if (rewinding) keys.add(threadKey);
    else keys.delete(threadKey);
    appAtomRegistry.set(rewindingThreadKeysAtom, keys);
  };
  let attachments: ReadonlyArray<DraftComposerAttachment> = [];
  let connectionLost = false;
  const restoreToDraft = () => {
    const restored = attachments;
    // The draft owns the files from here, so a later failure must not delete them.
    attachments = [];
    restoreMessageToDraft(draftKey, message, restored);
  };
  setRewinding(true);
  clearThreadComposerError(threadKey);
  try {
    const projection = readProjection(ref);
    if (
      (projection !== null && threadRuntimeIsActive(deriveThreadRuntime(projection))) ||
      (appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom)[threadKey] ?? [])
        .length > 0
    ) {
      throw new Error(m(msg("Interrupt the current turn before reverting checkpoints.")));
    }
    await waitForComposerDraftsLoaded();
    if (hasComposerDraftOperation(draftKey)) {
      throw new Error(m(msg("Wait for attachments to finish preparing before rewinding.")));
    }
    const connection = Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
    );
    if (connection === null) throw new Error(m(msg("The environment is not connected.")));
    attachments = await restoreAttachments(message, {
      environmentId,
      httpBaseUrl: connection.httpBaseUrl,
      createAssetUrl: input.createAssetUrl,
    });
    if (
      getComposerDraftSnapshot(draftKey).attachments.length + attachments.length >
      PROVIDER_SEND_TURN_MAX_ATTACHMENTS
    ) {
      throw new Error(
        m(msg("Make room for this message's attachments in the composer before rewinding.")),
      );
    }
    const checkpoint = findRevertCheckpoint(readProjection(ref), turnCount);
    const commandId = CommandId.make(uuidv4());
    const unrestored = await waitForThreadRewind(
      {
        registry: appAtomRegistry,
        threadAtom: environmentThreadDetails.stateAtom(ref),
        turnCount,
        requestId: commandId,
        revert: async () => {
          const result = await input.revertCheckpoint({
            environmentId,
            input: {
              commandId,
              threadId,
              turnCount,
              restoreFiles: input.restoreFiles,
              ...(checkpoint === undefined
                ? {}
                : { checkpointId: checkpoint.id, scopeId: checkpoint.scopeId }),
            },
          });
          if (result._tag !== "Failure") return;
          const error = squashAtomCommandFailure(result);
          connectionLost =
            isAtomCommandInterrupted(result) || shouldRetryThreadOutboxDelivery(error);
          throw error;
        },
      },
      m,
    );
    restoreToDraft();
    if (unrestored.length > 0) {
      Dialog.alert(
        m(msg("Some repositories were not rewound")),
        m(
          msg(
            "{count, plural, one {{repositories} had no snapshot from before these turns, so it keeps the changes. Check the uncommitted changes there.} other {{repositories} had no snapshot from before these turns, so they keep the changes. Check the uncommitted changes there.}}",
            { repositories: unrestored.join(", "), count: unrestored.length },
          ),
        ),
      );
    }
    return true;
  } catch (error) {
    if (connectionLost || isThreadRewindTimeoutError(error)) {
      restoreToDraft();
      setThreadComposerError(
        threadKey,
        m(msg("Could not confirm the rewind. Your message is back in the composer.")),
      );
      return false;
    }
    await discardAttachments(attachments);
    setThreadComposerError(
      threadKey,
      errorDisplayMessage(error, m) ?? m(msg("Failed to revert thread state.")),
    );
    return false;
  } finally {
    setRewinding(false);
  }
}
