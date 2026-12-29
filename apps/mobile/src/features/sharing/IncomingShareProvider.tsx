import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { EnvironmentId, PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts";
import {
  clearSharedPayloads,
  getResolvedSharedPayloadsAsync,
  getSharedPayloads,
  type ResolvedSharePayload,
  type SharePayload,
} from "expo-sharing";
import { msg } from "gt-react-native";
import { Atom } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { CommonActions, StackActions } from "@react-navigation/native";

import {
  buildIncomingShareDraft,
  isShareFileUriUnderOwnedRoots,
  selectIncomingShareAttachmentsForServer,
  type IncomingShareDestination,
  type IncomingShareDraft,
} from "./incoming-share-model";
import { createIncomingSharePayloadReader } from "./incoming-share-native";
import { IncomingShareInbox } from "./incoming-share-inbox";
import { persistComposerAttachmentFile } from "../../lib/composerImages";
import { subscribeAppActive } from "../../lib/appState";
import { coalescedRun } from "../../lib/coalescedRun";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { selectWorkspaceDetail } from "../layout/workspace/workspace-detail-selection";
import { isDraftThreadRoute, type NewTaskDraftRouteParams } from "../threads/thread-route-state";
import { makeIncomingShareImports } from "../threads/incomingShareImport";
import {
  liveNewTaskFlowKeys,
  newTaskFlowKey,
  readNewTaskFlowState,
} from "../threads/new-task-flow-state";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import {
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  newTaskComposerDraftsAtom,
  scheduleUnusedComposerAttachmentCleanup,
  undoComposerDraftMerge,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import {
  EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
  transitionIncomingSharePresentation,
} from "./incoming-share-presentation";
import {
  loadIncomingShareDrafts,
  removeIncomingShareDraft,
  writeIncomingShareDraft,
} from "./incoming-share-storage";

function receiveSharingEnabled(): boolean {
  if (Platform.OS === "android") {
    return true;
  }
  if (Platform.OS !== "ios") {
    return false;
  }
  return Constants.expoConfig?.extra?.iosPersonalTeamBuild !== true;
}

const getIncomingSharePayloads = createIncomingSharePayloadReader({
  platform: Platform.OS,
  readPayloads: getSharedPayloads,
});

async function resolvedPayloadsForFiles(): Promise<ReadonlyArray<ResolvedSharePayload>> {
  try {
    return await getResolvedSharedPayloadsAsync();
  } catch (error) {
    // Raw iOS copied file URLs remain usable; Android's File API can read content URIs when resolution fails.
    console.warn("[incoming-share] could not resolve shared file metadata", error);
    return [];
  }
}

async function incomingShareIdForPayloads(payloads: ReadonlyArray<SharePayload>): Promise<string> {
  const fingerprint = JSON.stringify(
    payloads.map((payload) => ({
      shareType: payload.shareType,
      mimeType: payload.mimeType ?? null,
      value: payload.value,
    })),
  );
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, fingerprint);
  return `share-${digest}`;
}

async function readBase64(uri: string): Promise<string> {
  const { File } = await import("expo-file-system");
  return new File(uri).base64();
}

async function readFileSize(uri: string): Promise<number | null> {
  const { File } = await import("expo-file-system");
  return new File(uri).size ?? null;
}

async function removeOwnedFile(uri: string): Promise<void> {
  if (!uri.startsWith("file:")) {
    return;
  }
  try {
    const { File, Paths } = await import("expo-file-system");
    // Delete only app-owned files; iOS open-in-place shares can reference the sender's original.
    const ownedRootUris = [
      Paths.document.uri,
      Paths.cache.uri,
      ...Object.values(Paths.appleSharedContainers ?? {}).map((directory) => directory.uri),
    ];
    if (!isShareFileUriUnderOwnedRoots(uri, ownedRootUris)) {
      return;
    }
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    console.warn("[incoming-share] could not remove temporary shared file", error);
  }
}

async function removeReplayedPayloadFiles(payloads: ReadonlyArray<SharePayload>): Promise<void> {
  const uris = new Set<string>();
  for (const payload of payloads) {
    if (["image", "file", "audio", "video"].includes(payload.shareType)) {
      uris.add(payload.value);
    }
  }
  if (uris.size === 0) {
    return;
  }
  const resolvedPayloads = payloads.some((payload) =>
    ["file", "audio", "video"].includes(payload.shareType),
  )
    ? []
    : await resolvedPayloadsForFiles();
  for (const payload of resolvedPayloads) {
    if (["image", "file", "audio", "video"].includes(payload.shareType) && payload.contentUri) {
      uris.add(payload.contentUri);
    }
  }
  await Promise.all([...uris].map(removeOwnedFile));
}

// Share the queue across remounts so lifecycle notifications cannot ingest one handoff twice.
const incomingShareInbox = new IncomingShareInbox({
  loadDrafts: loadIncomingShareDrafts,
  writeDraft: writeIncomingShareDraft,
  removeDraft: removeIncomingShareDraft,
  getPayloads: getIncomingSharePayloads,
  clearPayloads: clearSharedPayloads,
  buildDraft: async ({ payloads, id, createdAt }) => {
    const cleanupUris = new Set<string>();
    const persistedUris = new Set<string>();
    const hasGenericFilePayload = payloads.some((payload) =>
      ["file", "audio", "video"].includes(payload.shareType),
    );
    const resolvedPayloads =
      !hasGenericFilePayload && payloads.some((payload) => payload.shareType === "image")
        ? await resolvedPayloadsForFiles()
        : [];
    const draft = await buildIncomingShareDraft({
      payloads,
      resolvedPayloads,
      fileReader: {
        readBase64,
        persistFile: async (uri, name) => {
          const persistedUri = await persistComposerAttachmentFile(
            uri,
            name,
            PROVIDER_SEND_TURN_MAX_FILE_BYTES,
          );
          persistedUris.add(persistedUri);
          return persistedUri;
        },
        readSize: readFileSize,
        removeOwnedFile: (uri) => {
          cleanupUris.add(uri);
        },
      },
      id,
      createdAt,
    });
    return {
      draft,
      cleanup: async () => {
        await Promise.all([...cleanupUris].map(removeOwnedFile));
      },
      rollback: async () => {
        await Promise.all([...persistedUris].map(removeOwnedFile));
      },
    };
  },
  cleanupReplayedPayloads: removeReplayedPayloadFiles,
  idForPayloads: incomingShareIdForPayloads,
  now: () => new Date().toISOString(),
  onClearError: (error) => {
    console.warn("[incoming-share] could not acknowledge native payload", error);
  },
  onCleanupError: (error) => {
    console.warn("[incoming-share] could not remove temporary shared file", error);
  },
});

interface IncomingShareSnapshot {
  readonly dismissedImages: readonly IncomingShareDraft[];
  readonly selectedImageId: string | null;
  readonly drafts: ReadonlyArray<IncomingShareDraft>;
  readonly isLoading: boolean;
}

let snapshot: IncomingShareSnapshot = {
  drafts: [],
  isLoading: true,
  dismissedImages: [],
  selectedImageId: null,
};
const snapshotListeners = new Set<() => void>();
let presentation = EMPTY_INCOMING_SHARE_PRESENTATION_STATE;
let deferredForLink: ReadonlySet<string> | "loading" | null = null;

// Only the draft that accepted a handoff may import it.
const handedSharesAtom = Atom.make<Readonly<Record<string, string>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:incoming-share-handed"),
);

/** The share handed to the open draft of `flowKey`, if any. */
export const handedShareIdAtom = Atom.family((flowKey: string) =>
  Atom.make((get) => get(handedSharesAtom)[flowKey] ?? null).pipe(
    Atom.withLabel("mobile:incoming-share-handed:flow"),
  ),
);

export const noHandedShareIdAtom = Atom.make<string | null>(null).pipe(
  Atom.withLabel("mobile:incoming-share-handed:none"),
);

function isPendingShare(shareId: string | undefined): boolean {
  return shareId !== undefined && snapshot.drafts.some((draft) => draft.id === shareId);
}

// The draft write can survive a restart before the inbox acknowledges it.
// Reopen that exact draft so the existing import receipt makes the retry idempotent.
function savedShareDraftId(share: IncomingShareDraft): string | undefined {
  const { destination } = share;
  if (!destination) return undefined;
  const drafts = appAtomRegistry.get(newTaskComposerDraftsAtom);
  return Object.keys(drafts).find((key) => {
    const draft = drafts[key];
    return (
      draft?.project?.environmentId === destination.environmentId &&
      draft.project.projectId === destination.projectId &&
      !draft.bot?.home &&
      draft.importedShareIds?.includes(share.id)
    );
  });
}

function hasSharedImage(share: IncomingShareDraft): boolean {
  return share.attachments.some(
    (attachment) => attachment.type === "image" || attachment.mimeType.startsWith("image/"),
  );
}

let discardingImageId: string | null = null;
function dismissedImages(drafts: readonly IncomingShareDraft[]) {
  return drafts.filter(
    (share) => presentation.dismissedShareIds.includes(share.id) && hasSharedImage(share),
  );
}

function setPresentation(next: typeof presentation) {
  const previous = presentation.dismissedShareIds;
  presentation = next;
  if (
    previous.length === next.dismissedShareIds.length &&
    previous.every((id, i) => next.dismissedShareIds[i] === id)
  )
    return;
  snapshot = {
    ...snapshot,
    dismissedImages: dismissedImages(snapshot.drafts),
    selectedImageId: next.dismissedShareIds.at(-1) ?? null,
  };
  for (const listener of snapshotListeners) listener();
}

export function selectDismissedImage(id: string) {
  if (!snapshot.dismissedImages.some((share) => share.id === id)) return;
  setPresentation({
    ...presentation,
    dismissedShareIds: [...presentation.dismissedShareIds.filter((held) => held !== id), id],
  });
}

export function useDismissedImages() {
  const {
    drafts,
    dismissedImages: images,
    selectedImageId,
  } = useSyncExternalStore(subscribeIncomingShares, getIncomingShareSnapshot);
  const image = images.find((item) => item.id === selectedImageId) ?? images[0];
  return { image, images, newest: drafts[0] };
}

export async function discardSharedImage(
  expected: IncomingShareDraft,
  newest: IncomingShareDraft = expected,
) {
  if (discardingImageId) return;
  const changed = () => Dialog.alert(m(msg("The pending share changed. Nothing was discarded.")));
  const image = snapshot.dismissedImages.find(({ id }) => id === expected.id);
  if (
    snapshot.drafts[0]?.id !== newest.id ||
    snapshot.drafts[0].createdAt !== newest.createdAt ||
    !image ||
    image.destination ||
    image.createdAt !== expected.createdAt
  )
    return changed();
  discardingImageId = image.id;
  try {
    const remaining = await incomingShareInbox.discard(image, newest);
    publish(remaining);
    if (remaining.some((item) => item.id === image.id)) return changed();
    scheduleUnusedComposerAttachmentCleanup(image.attachments);
  } catch {
    Dialog.alert(m(msg("Could not discard shared content")));
  } finally {
    discardingImageId = null;
  }
}

export function resumeSharedImage(id: string, createdAt?: string) {
  const image = snapshot.dismissedImages.find((share) => share.id === id);
  if (
    !image ||
    discardingImageId ||
    (createdAt && image.createdAt !== createdAt) ||
    !rootNavigationRef.isReady() ||
    deferredForLink === "loading"
  )
    return;
  const state = rootNavigationRef.getRootState();
  const route = state?.routes[state.index];
  if (route?.name !== "Home" && route?.name !== "Thread") return;
  // A tablet can have an unrelated draft open alongside the thread list.
  if (deferredForLink)
    deferredForLink = new Set([...deferredForLink].filter((held) => held !== id));
  setPresentation({
    presentedShareId: id,
    dismissedShareIds: presentation.dismissedShareIds.filter((dismissed) => dismissed !== id),
  });
  openIncomingShare(image, { separateDraft: true });
}

function handPendingShareToOpenDraft(
  route: { readonly key: string; readonly params?: object },
  share: IncomingShareDraft,
): "handled" | "separate" {
  const flowKey = newTaskFlowKey(route);
  if (flowKey === undefined) return "separate";
  const draft = (route.params as { draft: NewTaskDraftRouteParams }).draft;
  const routeShareId = Array.isArray(draft.incomingShareId)
    ? draft.incomingShareId[0]
    : draft.incomingShareId;
  const handed = appAtomRegistry.get(handedSharesAtom);
  if (isPendingShare(routeShareId) || isPendingShare(handed[flowKey])) return "handled";
  if (Object.values(handed).includes(share.id)) return "handled";
  // Back from a picker can uncover a different, otherwise eligible project draft.
  if (share.destination || (presentation.presentedShareId === share.id && hasSharedImage(share)))
    return "separate";

  // A reopened draft may not have written to its flow yet. Its stored Home flag
  // is authoritative even while the bot list and project catalog are loading.
  const routeDraftId = Array.isArray(draft.draftId) ? draft.draftId[0] : draft.draftId;
  const draftKey = readNewTaskFlowState(flowKey).draftKey ?? routeDraftId;
  const current = draftKey ? getComposerDraftSnapshot(draftKey) : null;
  if (current?.bot?.home) return "separate";
  if (hasSharedImage(share)) {
    const project =
      current?.project && appAtomRegistry.get(environmentProjects.projectAtom(current.project));
    if (!project || project.isScratch) return "separate";
  }
  appAtomRegistry.set(handedSharesAtom, { ...handed, [flowKey]: share.id });
  return "handled";
}

function publish(drafts: ReadonlyArray<IncomingShareDraft>) {
  snapshot = { ...snapshot, drafts, isLoading: false, dismissedImages: dismissedImages(drafts) };
  for (const listener of snapshotListeners) listener();
  presentPendingIncomingShare();
}

function subscribeIncomingShares(onChange: () => void) {
  snapshotListeners.add(onChange);
  return () => {
    snapshotListeners.delete(onChange);
  };
}

function getIncomingShareSnapshot() {
  return snapshot;
}

function reportRefreshFailure(cause: unknown) {
  console.warn(
    "[incoming-share] refresh failed",
    cause,
    cause instanceof Error ? cause.cause : null,
  );
  const error =
    cause instanceof Error ? cause : new Error(m(msg("Could not import shared content.")));
  Dialog.alert(m(msg("Could not import shared content")), error.message, [
    { text: m(msg("Dismiss")), style: "cancel" },
    { text: m(msg("Retry")), onPress: () => void refreshIncomingShares() },
  ]);
}

// A resume while a refresh runs may carry a native handoff that refresh already
// passed, so it queues one more refresh instead of joining the running one.
const refreshIncomingShares = coalescedRun(async () => {
  const enabled = receiveSharingEnabled();
  let drafts: ReadonlyArray<IncomingShareDraft>;
  try {
    drafts = await incomingShareInbox.refresh({ ingestNative: enabled });
  } catch (cause) {
    const persisted = await incomingShareInbox.refresh({ ingestNative: false }).catch(() => null);
    drafts = persisted ?? snapshot.drafts;
    reportRefreshFailure(cause);
  }
  try {
    if (drafts.length > 0) await waitForComposerDraftsLoaded();
    publish(drafts);
  } catch (cause) {
    reportRefreshFailure(cause);
  }
});

/**
 * Opens the pending share as a new-task draft unless the user already
 * dismissed it. Runs whenever the inbox or the root navigation state changes.
 */
export function presentPendingIncomingShare(): void {
  if (!rootNavigationRef.isReady()) return;
  const state = rootNavigationRef.getRootState();
  if (!state) return;
  const route = state.routes[state.index];
  const share = snapshot.drafts[0];
  // The persisted inbox can load on either side of ThreadLink's access check.
  // Hold those shares until Home without diverting a later, intentional share.
  if (route?.name === "Home") deferredForLink = null;
  if (route?.name === "ThreadLink" || deferredForLink === "loading") {
    deferredForLink = snapshot.isLoading
      ? "loading"
      : new Set(snapshot.drafts.map((draft) => draft.id));
    if (presentation.presentedShareId) setPresentation({ ...presentation, presentedShareId: null });
    return;
  }
  if (share && deferredForLink?.has(share.id)) return;
  const isDraft = isDraftThreadRoute(route);
  let separateDraft = false;
  if (route && isDraft && share && !presentation.dismissedShareIds.includes(share.id)) {
    separateDraft = handPendingShareToOpenDraft(route, share) === "separate";
  }
  const transition = transitionIncomingSharePresentation(presentation, {
    isShareSheetPresented: (isDraft && !separateDraft) || route?.name === "NewTaskProject",
    pendingShareIds: snapshot.drafts.map((draft) => draft.id),
  });
  setPresentation(transition.state);
  if (transition.shareIdToPresent && share) openIncomingShare(share, { separateDraft });
}

function openIncomingShare(
  share: IncomingShareDraft,
  { separateDraft }: { separateDraft: boolean },
) {
  const draftId = savedShareDraftId(share);
  // An unbound draft can select the last project and stage its image before Send.
  if (!draftId && (separateDraft || share.destination || hasSharedImage(share))) {
    rootNavigationRef.dispatch(StackActions.push("NewTaskProject", { incomingShareId: share.id }));
    return;
  }
  rootNavigationRef.dispatch(
    selectWorkspaceDetail({
      name: "Thread",
      params: { draft: { draftId, incomingShareId: share.id } },
    }),
  );
}

/** App-lifetime: loads the inbox and re-ingests native handoffs on every resume. */
export function startIncomingShareInbox(): () => void {
  void refreshIncomingShares();
  return receiveSharingEnabled()
    ? subscribeAppActive(() => void refreshIncomingShares())
    : () => {};
}

async function consumeShare(shareId: string) {
  publish(await incomingShareInbox.consume(shareId));
}

async function reserveShare(shareId: string, destination: IncomingShareDestination) {
  const { drafts, reservation } = await incomingShareInbox.reserve(shareId, destination);
  publish(drafts);
  return reservation;
}

async function releaseShareReservation(
  shareId: string,
  expectedDestination: IncomingShareDestination,
) {
  publish(await incomingShareInbox.releaseReservation(shareId, expectedDestination));
}

/** Moves shares into new-task drafts; see makeIncomingShareImports. */
export const incomingShareImports = makeIncomingShareImports({
  registry: appAtomRegistry,
  getShare: (shareId) => snapshot.drafts.find((draft) => draft.id === shareId) ?? null,
  reserve: reserveShare,
  release: releaseShareReservation,
  consume: consumeShare,
  readDraft: getComposerDraftSnapshot,
  undoMerge: undoComposerDraftMerge,
  mergeIntoDraft: mergeComposerDraftContent,
  selectAttachments: (share, environmentId) =>
    selectIncomingShareAttachmentsForServer({
      attachments: share.attachments,
      serverConfig: appAtomRegistry.get(
        serverEnvironment.configValueAtom(EnvironmentId.make(environmentId)),
      ),
    }),
  releaseUnusedAttachments: scheduleUnusedComposerAttachmentCleanup,
  onWarnings: (warnings) => {
    Dialog.alert(m(msg("Some shared content was skipped")), warnings.join("\n"));
  },
  onImportFailure: (target, error) => {
    Dialog.alert(
      m(msg("Could not import shared content")),
      error instanceof Error
        ? (errorDisplayMessage(error, m) ?? error.message)
        : m(msg("The shared content could not be saved.")),
      [
        {
          text: m(msg("Cancel import")),
          style: "cancel",
          onPress: () => void incomingShareImports.cancel(target),
        },
        { text: m(msg("Retry")), onPress: () => incomingShareImports.retry(target) },
      ],
      { cancelable: false },
    );
  },
  onCancelFailure: (target, error) => {
    Dialog.alert(
      m(msg("Could not cancel import")),
      error instanceof Error
        ? (errorDisplayMessage(error, m) ?? error.message)
        : m(msg("The shared content could not be restored safely.")),
      [
        { text: m(msg("Retry import")), onPress: () => incomingShareImports.retry(target) },
        { text: m(msg("Retry cancel")), onPress: () => void incomingShareImports.cancel(target) },
      ],
      { cancelable: false },
    );
  },
  leave: (target) => {
    // Cancellation keeps the inbox copy. Back must not immediately offer it again.
    setPresentation({
      presentedShareId:
        presentation.presentedShareId === target.shareId ? null : presentation.presentedShareId,
      dismissedShareIds: [...new Set([...presentation.dismissedShareIds, target.shareId])],
    });
    rootNavigationRef.dispatch({
      ...CommonActions.goBack(),
      source: target.routeKey,
      target: rootNavigationRef.getRootState()?.key,
    });
  },
});

/** Abandons the share imports of draft routes that left the stack. */
export function pruneIncomingShareImports(state: Parameters<typeof liveNewTaskFlowKeys>[0]) {
  const live = liveNewTaskFlowKeys(state);
  void incomingShareImports.prune(live);
  const handed = appAtomRegistry.get(handedSharesAtom);
  if (Object.keys(handed).some((flowKey) => !live.has(flowKey))) {
    appAtomRegistry.set(
      handedSharesAtom,
      Object.fromEntries(Object.entries(handed).filter(([flowKey]) => live.has(flowKey))),
    );
  }
}

export function useIncomingShare() {
  const { drafts, isLoading } = useSyncExternalStore(
    subscribeIncomingShares,
    getIncomingShareSnapshot,
  );
  return {
    pendingShare: drafts[0] ?? null,
    isLoading,
    getShare: (shareId: string) => drafts.find((draft) => draft.id === shareId) ?? null,
    releaseShareReservation,
  };
}
