import { EnvironmentId, PROVIDER_SEND_TURN_MAX_ATTACHMENTS, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import {
  COMPOSER_DRAFT_STORAGE_KEY,
  DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { removeLocalStorageItem } from "../../hooks/useLocalStorage";
import { isMacPlatform } from "../../lib/utils";
import {
  PROMPT_STASH_STORAGE_KEY,
  usePromptStashStore,
  writePromptStashStorageForTest,
} from "../../promptStashStore";
import {
  addPreparingComposerImages,
  countPreparingComposerImages,
  removePreparingComposerImages,
} from "./preparingComposerImages";
import { useComposerStash } from "./useComposerStash";

const releaseUpload = vi.hoisted(() => vi.fn());
vi.mock(import("../../lib/attachmentUploadQueue"), async (importOriginal) => ({
  ...(await importOriginal()),
  releasePersistedAttachmentUpload: releaseUpload,
  verifyStashedAttachmentUpload: async () => ({ status: "verified" as const }),
}));

type StashInput = Parameters<typeof useComposerStash>[0];

function Harness({ input }: { input: StashInput }) {
  useComposerStash(input);
  return null;
}

function RestoreHarness({ input }: { input: StashInput }) {
  const { restoreStashEntryStable, stashQueue } = useComposerStash(input);
  return (
    <button type="button" onClick={() => void restoreStashEntryStable(stashQueue[0]!)}>
      Restore
    </button>
  );
}

const environmentId = EnvironmentId.make("stash-env");

function stashInput(target: DraftId, promptRef: { current: string }): StashInput {
  return {
    environmentId,
    composerDraftTarget: target,
    promptRef,
    readAttachmentDraft: () =>
      useComposerDraftStore.getState().getComposerDraft(target) ?? { images: [], files: [] },
    readTerminalContexts: () => [],
    routeThreadRef: { environmentId, threadId: ThreadId.make("stash-thread") },
    projectSelectionRequired: false,
    pendingUserInputs: [],
    activePendingProgress: null,
    prompt: promptRef.current,
    composerMenuOpen: false,
    isComposerCollapsedMobile: false,
    composerPreviewAnnotations: [],
    composerReviewComments: [],
    composerThreadContexts: [],
    attachmentTargetKey: target,
    isComposerDraftTargetOpen: () => true,
    composerEditorRef: { current: null },
    isRevertingCheckpoint: () => false,
    pendingThreadImportsRef: { current: new Map() },
    setComposerCursor: vi.fn(),
    setComposerTrigger: vi.fn(),
    importContextRecords: () => new Map(),
    expandMobileComposer: vi.fn(),
  };
}

it("keeps the draft when stashing while a pasted image is still compressing", async () => {
  const target = DraftId.make("stash-preparing-image");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => {
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
    },
  };
  addPreparingComposerImages(target, [
    {
      id: "pasted",
      name: "shot.png",
      file: new File(["png"], "shot.png", { type: "image/png" }),
      hidden: false,
    },
  ]);
  using _preparing = {
    [Symbol.dispose]: () => removePreparingComposerImages(target, new Set(["pasted"])),
  };
  const promptRef = { current: "Describe this screenshot" };
  await using _screen = await render(<Harness input={stashInput(target, promptRef)} />);

  const mod = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", ...mod, bubbles: true, cancelable: true }),
    );
  });

  expect(usePromptStashStore.getState().entries).toEqual([]);
  expect(promptRef.current).toBe("Describe this screenshot");
  expect(countPreparingComposerImages(target)).toBe(1);
});

it("keeps a stashed file that shares metadata with a draft file", async () => {
  const target = DraftId.make("stash-file-same-metadata");
  using _draft = {
    [Symbol.dispose]: () => useComposerDraftStore.getState().clearComposerContent(target),
  };
  using _stash = {
    [Symbol.dispose]: () => {
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
    },
  };
  const draftFile = {
    type: "file" as const,
    id: "draft-file",
    name: "same.log",
    mimeType: "text/plain",
    sizeBytes: 4,
    file: null,
    uploadedAttachmentId: "draft-upload",
    uploadEnvironmentId: environmentId,
  };
  useComposerDraftStore.getState().addFiles(target, [draftFile]);
  usePromptStashStore.getState().stashEntry({
    id: "stash-file-same-metadata",
    createdAt: "2026-12-19T00:00:00.000Z",
    prompt: "Stashed log",
    attachments: [],
    droppedImageNames: [],
    files: [
      {
        id: "stashed-file",
        name: draftFile.name,
        mimeType: draftFile.mimeType,
        sizeBytes: draftFile.sizeBytes,
        attachmentId: "stashed-upload",
        environmentId,
      },
    ],
  });
  await using screen = await render(<RestoreHarness input={stashInput(target, { current: "" })} />);

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => expect(usePromptStashStore.getState().entries).toEqual([]));
  expect(useComposerDraftStore.getState().getComposerDraft(target)?.files).toEqual([
    draftFile,
    expect.objectContaining({ id: "stashed-file", uploadedAttachmentId: "stashed-upload" }),
  ]);
});

it("a full composer turns stashed files away without deleting uploads other drafts need", async () => {
  releaseUpload.mockReset();
  const target = DraftId.make("stash-files-needed-elsewhere");
  const sending = DraftId.make("stash-files-needed-by-send");
  const sent = Promise.withResolvers<void>();
  using _cleanup = {
    [Symbol.dispose]: () => {
      sent.resolve();
      useComposerDraftStore.getState().clearComposerContent(target);
      writePromptStashStorageForTest("");
      removeLocalStorageItem(PROMPT_STASH_STORAGE_KEY);
      removeLocalStorageItem(COMPOSER_DRAFT_STORAGE_KEY);
    },
  };
  const uploaded = (id: string) => ({
    type: "file" as const,
    id,
    name: `${id}.log`,
    mimeType: "text/plain",
    sizeBytes: 4,
    file: null,
    uploadedAttachmentId: `${id}-upload`,
    uploadEnvironmentId: environmentId,
  });
  const stashed = (id: string) => ({
    id,
    name: `${id}.log`,
    mimeType: "text/plain",
    sizeBytes: 4,
    attachmentId: `${id}-upload`,
    environmentId,
  });
  const drafts = useComposerDraftStore.getState();
  drafts.addFiles(
    target,
    Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }, (_, index) =>
      uploaded(`full-${index}`),
    ),
  );
  drafts.addFiles(sending, [uploaded("sending")]);
  drafts.clearComposerContent(sending, { keepSavedUntil: sent.promise });
  localStorage.setItem(
    COMPOSER_DRAFT_STORAGE_KEY,
    JSON.stringify({
      state: {
        draftsByThreadKey: {
          "other-tab-thread": { prompt: "", attachments: [], files: [stashed("other-tab")] },
        },
        draftThreadsByThreadKey: {},
        logicalProjectDraftThreadKeyByLogicalProjectKey: {},
      },
      version: 9,
    }),
  );
  usePromptStashStore.getState().stashEntry({
    id: "stash-files-needed-elsewhere",
    createdAt: "2026-12-19T00:00:00.000Z",
    prompt: "",
    attachments: [],
    droppedImageNames: [],
    files: [stashed("other-tab"), stashed("sending"), stashed("unneeded")],
  });
  await using screen = await render(<RestoreHarness input={stashInput(target, { current: "" })} />);

  await act(() => {
    screen.container.querySelector("button")!.click();
  });

  await vi.waitFor(() => expect(usePromptStashStore.getState().entries).toEqual([]));
  expect(releaseUpload.mock.calls.map(([upload]) => upload.attachmentId)).toEqual([
    "unneeded-upload",
  ]);
});
