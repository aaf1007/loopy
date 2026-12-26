import {
  makeThreadRequestsResolvedAnnouncer,
  userInputDraftKey,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  ApprovalRequestId,
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { beforeEach, expect, it, onTestFinished, vi } from "vite-plus/test";
import { composerTargetKey, useComposerDraftStore } from "./composerDraftStore";
import { restoreComposerDraft } from "./components/chat/chatViewSend";
import {
  addPreparingComposerImages,
  cancelPreparingComposerImages,
  getPreparingComposerImages,
} from "./components/chat/preparingComposerImages";
import { toastManager } from "./components/ui/toast";
import { shouldRenderThreadScopedToast } from "./components/ui/toast.logic";
import { formatInlineContextReference } from "./lib/composerContextReferences";
import {
  fileContextReference,
  imageContextReference,
  threadContextReference,
} from "./lib/composerContextRecords";
import {
  questionAttachmentDraftId,
  countQuestionAttachments,
  questionAttachmentDraftPrefix,
  changeQuestionAttachmentPreparation,
  clearQuestionAttachmentDraft,
  usePendingUserInputAnswers,
  useQuestionAttachmentPreparation,
} from "./questionAttachments";

const release = vi.hoisted(() => vi.fn());
vi.mock("./lib/attachmentUploadQueue", () => ({ releaseDraftAttachments: release }));
const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");
const requestId = ApprovalRequestId.make("request-1");
beforeEach(() => {
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  useQuestionAttachmentPreparation.setState({ counts: {} });
  usePendingUserInputAnswers.setState({}, true);
  release.mockClear();
});
it("keeps question files separate from the normal draft and other questions", () => {
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const store = useComposerDraftStore.getState();
  const first = questionAttachmentDraftId(environmentId, threadId, requestId, "first");
  const second = questionAttachmentDraftId(environmentId, threadId, requestId, "second");
  store.setPrompt({ environmentId, threadId }, "Unsent prompt");
  const image = {
    type: "image" as const,
    id: "image-1",
    name: "image.png",
    mimeType: "image/png",
    sizeBytes: 5,
    previewUrl: "blob:question-image",
    file: new File(["image"], "image.png", { type: "image/png" }),
  };
  store.addImages(first, [image]);
  store.addFiles(second, [
    {
      type: "file",
      id: "file-1",
      name: "spec.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
      file: new File(["spec"], "spec.txt", { type: "text/plain" }),
    },
  ]);
  changeQuestionAttachmentPreparation(first, 1);
  expect(store.getComposerDraft(first)?.images).toHaveLength(1);
  expect(store.getComposerDraft(second)?.files).toHaveLength(1);
  clearQuestionAttachmentDraft(first);
  expect(store.getComposerDraft(first)).toBeNull();
  expect(store.getComposerDraft(second)?.files).toHaveLength(1);
  expect(store.getComposerDraft({ environmentId, threadId })?.prompt).toBe("Unsent prompt");
  expect(useQuestionAttachmentPreparation.getState().counts[first]).toBeUndefined();
  expect(release).toHaveBeenCalledWith([image]);
  expect(revoke).toHaveBeenCalledWith(image.previewUrl);
  revoke.mockRestore();
});
it("does not clear another environment whose id contains a question prefix", () => {
  const otherEnvironment = EnvironmentId.make(
    `${environmentId}:question-${encodeURIComponent(JSON.stringify(threadId))}-nested`,
  );
  const otherKey = questionAttachmentDraftId(otherEnvironment, threadId, requestId, "q");
  const ownKey = questionAttachmentDraftId(environmentId, threadId, requestId, "q");
  const store = useComposerDraftStore.getState();
  store.setPrompt(otherKey, "Keep this answer");
  store.setPrompt(ownKey, "Discard this answer");
  const prefix = questionAttachmentDraftPrefix(environmentId, threadId);
  for (const key of [ownKey, otherKey]) {
    if (key.startsWith(prefix)) clearQuestionAttachmentDraft(key);
  }
  expect(store.getComposerDraft(ownKey)).toBeNull();
  expect(store.getComposerDraft(otherKey)?.prompt).toBe("Keep this answer");
});

it("counts files, images, and pending preparation across the shared question budget", () => {
  const first = questionAttachmentDraftId(environmentId, threadId, requestId, "first");
  const second = questionAttachmentDraftId(environmentId, threadId, requestId, "second");
  const other = questionAttachmentDraftId(
    EnvironmentId.make("other"),
    threadId,
    requestId,
    "first",
  );
  const store = useComposerDraftStore.getState();
  store.addFiles(
    second,
    Array.from({ length: 6 }, (_, index) => ({
      type: "file" as const,
      id: `file-${index}`,
      name: `spec-${index}.txt`,
      mimeType: "text/plain",
      sizeBytes: 4,
      file: new File(["spec"], `spec-${index}.txt`),
    })),
  );
  store.addImages(first, [
    {
      type: "image",
      id: "image",
      name: "image.png",
      mimeType: "image/png",
      sizeBytes: 5,
      previewUrl: "blob:count-test",
      file: new File(["image"], "image.png"),
    },
  ]);
  changeQuestionAttachmentPreparation(second, 1);
  changeQuestionAttachmentPreparation(other, 8);
  expect(countQuestionAttachments([first, second])).toBe(8);
  expect(countQuestionAttachments([second])).toBe(7);
  changeQuestionAttachmentPreparation(second, -1);
  expect(countQuestionAttachments([first, second])).toBe(7);
});

it("clears attachment drafts for requests the thread resolved, wherever they were answered", () => {
  const store = useComposerDraftStore.getState();
  const pending = RuntimeRequestId.make("pending");
  const resolved = RuntimeRequestId.make("resolved");
  const otherThread = ThreadId.make("thread-2");
  const keep = questionAttachmentDraftId(environmentId, threadId, pending, "first");
  const drop = questionAttachmentDraftId(environmentId, threadId, resolved, "first");
  const elsewhere = questionAttachmentDraftId(environmentId, otherThread, resolved, "first");
  for (const key of [keep, drop, elsewhere]) store.setPrompt(key, "Answer context");
  changeQuestionAttachmentPreparation(drop, 1);
  usePendingUserInputAnswers.setState({
    [userInputDraftKey(environmentId, threadId, resolved)]: { first: { customAnswer: "Sent" } },
  });

  // The thread's projection synchronizes with only `pending` left, e.g. after
  // `resolved` was answered on another device while no composer showed it.
  makeThreadRequestsResolvedAnnouncer(
    environmentId,
    threadId,
  )([
    { id: pending, status: "pending" },
    { id: resolved, status: "resolved", answers: { first: "Sent" } },
  ]);

  expect(store.getComposerDraft(keep)?.prompt).toBe("Answer context");
  expect(store.getComposerDraft(drop)).toBeNull();
  expect(store.getComposerDraft(elsewhere)?.prompt).toBe("Answer context");
  expect(useQuestionAttachmentPreparation.getState().counts[drop]).toBeUndefined();
  // An answered question's text was sent, so it does not come back as a draft.
  expect(store.getComposerDraft({ environmentId, threadId })).toBeNull();
  expect(usePendingUserInputAnswers.getState()).toEqual({});
});

// Stop cancels an open question; a provider timeout expires it. Neither sends the answer.
it.each(["cancelled", "expired"] as const)(
  "returns typed answers and their thread chips to the thread draft when a question is %s",
  (status) => {
    const store = useComposerDraftStore.getState();
    const request = RuntimeRequestId.make("stopped");
    const reference = threadContextRecord(
      { environmentId, threadId: ThreadId.make("reference-thread") },
      "Reference work",
    );
    const answer = `Purple, like ${formatInlineContextReference(threadContextReference(reference))}`;
    store.setPrompt({ environmentId, threadId }, "Earlier draft");
    const questionDraft = questionAttachmentDraftId(environmentId, threadId, request, "first");
    store.setThreadContexts(questionDraft, [reference]);
    store.addFiles(questionDraft, [
      {
        type: "file",
        id: "notes",
        name: "notes.txt",
        mimeType: "text/plain",
        sizeBytes: 5,
        file: new File(["notes"], "notes.txt", { type: "text/plain" }),
      },
    ]);
    const photo = {
      type: "image" as const,
      id: "photo",
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 5,
      previewUrl: "blob:photo",
      file: new File(["photo"], "photo.png", { type: "image/png" }),
    };
    store.addImages(questionDraft, [photo]);
    const savedPhoto = {
      id: "photo",
      name: "photo.png",
      mimeType: "image/png",
      sizeBytes: 5,
      dataUrl: "data:image/png;base64,cGhvdG8=",
    };
    void store.syncPersistedAttachments(questionDraft, [savedPhoto]);
    usePendingUserInputAnswers.setState({
      [userInputDraftKey(environmentId, threadId, request)]: {
        first: { customAnswer: answer },
        second: { customAnswer: "  " },
        third: { customAnswer: "Also this" },
      },
    });

    makeThreadRequestsResolvedAnnouncer(environmentId, threadId)([{ id: request, status }]);

    expect(store.getComposerDraft({ environmentId, threadId })).toMatchObject({
      prompt: `Earlier draft\n\n${answer}\n\nAlso this`,
      threadContexts: [reference],
      files: [expect.objectContaining({ name: "notes.txt" })],
      images: [expect.objectContaining({ id: "photo" })],
      persistedAttachments: [savedPhoto],
    });
    expect(usePendingUserInputAnswers.getState()).toEqual({});
  },
);

it.each(["cancelled", "expired"] as const)(
  "returns preparing images to the thread draft when a question is %s",
  (status) => {
    const unanswered = RuntimeRequestId.make("request");
    const answered = RuntimeRequestId.make("request-other");
    const target = composerTargetKey({ environmentId, threadId });
    const preparing = [
      [threadId, unanswered, "first", "move-first"],
      [threadId, unanswered, "second", "move-second"],
      [threadId, answered, "first", "discard"],
      [ThreadId.make("other-thread"), unanswered, "first", "stay"],
    ] as const;
    const keys = preparing.map(([thread, request, question, id]) => {
      const key = questionAttachmentDraftId(environmentId, thread, request, question);
      addPreparingComposerImages(key, [
        { id, name: "screenshot.png", file: new File(["image"], "screenshot.png"), hidden: false },
      ]);
      changeQuestionAttachmentPreparation(key, 1);
      return key;
    });
    using _cleanup = {
      [Symbol.dispose]: () => {
        for (const key of [...keys, target]) cancelPreparingComposerImages(key);
      },
    };

    makeThreadRequestsResolvedAnnouncer(
      environmentId,
      threadId,
    )([
      { id: unanswered, status },
      { id: answered, status: "resolved", answers: { first: "Sent" } },
    ]);

    expect(getPreparingComposerImages(target).map(({ id }) => id)).toEqual([
      "move-first",
      "move-second",
    ]);
    expect(keys.slice(0, 3).flatMap(getPreparingComposerImages)).toEqual([]);
    expect(getPreparingComposerImages(keys[3]!).map(({ id }) => id)).toEqual(["stay"]);
  },
);

it.each(["failed send", "stopped question"] as const)(
  "a %s names the attachments a full draft has no room for",
  (path) => {
    const notify = vi.spyOn(toastManager, "add");
    onTestFinished(() => notify.mockRestore());
    const store = useComposerDraftStore.getState();
    const thread = { environmentId, threadId };
    const image = (id: string) => ({
      type: "image" as const,
      id,
      name: `${id}.png`,
      mimeType: "image/png",
      sizeBytes: 1,
      previewUrl: `blob:${id}`,
      file: new File(["x"], `${id}.png`, { type: "image/png" }),
    });
    store.setPrompt(thread, "Newer");
    store.addImages(
      thread,
      Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1 }, (_, index) =>
        image(`newer-${index}`),
      ),
    );
    const images = [image("fits"), image("too-many")];
    const notes = {
      type: "file" as const,
      id: "notes",
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 1,
      file: new File(["x"], "notes.txt", { type: "text/plain" }),
    };
    const [fits, tooMany] = images.map((item) =>
      formatInlineContextReference(imageContextReference(item)),
    );
    const text = `Unsent ${fits} ${tooMany} ${formatInlineContextReference(fileContextReference(notes))} end`;

    if (path === "failed send") {
      restoreComposerDraft(thread, {
        draftText: text,
        messageText: text,
        images,
        files: [notes],
        attachments: [...images, notes],
        terminalContexts: [],
        previewAnnotations: [],
        reviewComments: [],
        threadContexts: [],
        environmentContexts: [],
        replyTo: null,
      });
    } else {
      const request = RuntimeRequestId.make("stopped-full");
      const questionDraft = questionAttachmentDraftId(environmentId, threadId, request, "first");
      store.addImages(questionDraft, images);
      store.addFiles(questionDraft, [notes]);
      usePendingUserInputAnswers.setState({
        [userInputDraftKey(environmentId, threadId, request)]: { first: { customAnswer: text } },
      });
      makeThreadRequestsResolvedAnnouncer(
        environmentId,
        threadId,
      )([{ id: request, status: "cancelled" }]);
    }

    const draft = store.getComposerDraft(thread);
    expect(draft?.images.at(-1)?.name).toBe("fits.png");
    expect(draft?.files).toEqual([]);
    expect(draft?.prompt).toBe(`Newer\n\nUnsent ${fits} end`);
    // The composer can be a side chat docked beside the thread the route names.
    const parent = { environmentId, threadId: ThreadId.make("parent-thread") };
    const shown = notify.mock.calls.filter(([toast]) =>
      shouldRenderThreadScopedToast(toast.data, parent),
    );
    expect(shown.map(([toast]) => toast.description)).toEqual([
      expect.stringContaining("too-many.png, notes.txt"),
    ]);
  },
);
