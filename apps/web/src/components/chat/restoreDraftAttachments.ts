import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";

import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadTarget,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { fileContextReference, imageContextReference } from "../../lib/composerContextRecords";
import { removeInlineContextReference } from "../../lib/composerContextReferences";
import { toastManager } from "../ui/toast";

/** Returns attachments to a draft. Any past the per-message limit lose their chips and are named in a toast. */
export function restoreDraftAttachments(
  target: ComposerThreadTarget,
  images: ComposerImageAttachment[],
  files: ComposerFileAttachment[],
): void {
  const store = useComposerDraftStore.getState();
  const dropped: Array<{ readonly name: string; readonly contextId: string }> = [];
  store.addImages(target, images, {
    onCapacityExceeded: (image) =>
      dropped.push({ name: image.name, contextId: imageContextReference(image).contextId }),
  });
  store.addFiles(target, files, {
    onCapacityExceeded: (file) =>
      dropped.push({ name: file.name, contextId: fileContextReference(file).contextId }),
  });
  if (dropped.length === 0) return;
  const prompt = store.getComposerDraft(target)?.prompt ?? "";
  const chipFreePrompt = removeInlineContextReference(
    prompt,
    new Set(dropped.map(({ contextId }) => contextId)),
  ).prompt;
  if (chipFreePrompt !== prompt) store.setPrompt(target, chipFreePrompt);
  // Not scoped to the thread: a side chat docked beside its parent is not the route's thread.
  toastManager.add({
    type: "warning",
    title: m(msg("Some attachments were not restored")),
    description: m(
      msg("{names} could not be restored: the composer is at its {limit}-attachment limit.", {
        names: dropped.map(({ name }) => name).join(", "),
        limit: PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
      }),
    ),
  });
}
