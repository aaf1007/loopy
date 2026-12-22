import { RegistryContext } from "@effect/atom-react";
import {
  CheckpointId,
  CheckpointScopeId,
  EnvironmentId,
  type MessageId,
  type OrchestrationV2ThreadProjection,
  ProviderSessionId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
} from "@t3tools/contracts";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  v2MessageRow,
  v2Projection,
  v2ThreadId,
} from "../../../../../packages/client-runtime/src/state/orchestrationV2TestFixtures";

type AlertButton = { text: string; onPress?: () => void };
const mocks = vi.hoisted(() => ({
  alert: vi.fn<(title: string, message: string, buttons: AlertButton[]) => void>(),
  revert: vi.fn(),
  download: vi.fn(),
  focus: vi.fn(),
  deleted: [] as string[],
  ids: 0,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios", select: (options: Record<string, unknown>) => options.ios },
  Pressable: (props: {
    children: ReactNode;
    disabled?: boolean;
    accessibilityLabel?: string;
    onPress: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => navigation }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: {
    actions: ReadonlyArray<{ id: string; title: string; attributes?: { disabled?: boolean } }>;
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) =>
    props.actions.map((action) => (
      <button
        key={action.id}
        type="button"
        aria-label={action.title}
        disabled={action.attributes?.disabled}
        onClick={() => props.onPressAction({ nativeEvent: { event: action.id } })}
      />
    )),
}));
vi.mock("./CopyTextButton", () => ({ CopyTextButton: () => null }));
vi.mock("../prompt-links/prompt-link-actions", () => ({ copyPromptLink: vi.fn() }));
vi.mock("../../lib/attachmentDownload", () => ({ downloadAttachmentForPreview: mocks.download }));
vi.mock("../../lib/attachmentUpload", () => ({ releasePendingAttachmentUploads: vi.fn() }));
vi.mock("../../lib/foreground-handoff", () => ({ beginForegroundHandoff: () => () => {} }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => `uuid-${++mocks.ids}` }));
vi.mock("../../state/assets", () => ({ assetEnvironment: { createUrl: "createUrl" } }));
vi.mock("../../state/attachments", () => ({ attachmentEnvironment: {} }));
vi.mock("../../state/filesystem", () => ({ filesystemEnvironment: { taskFolder: "taskFolder" } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.revert }));
vi.mock("../../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => createAssetUrl }));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  environmentSession: { preparedConnectionValueAtom: () => connectionAtom },
}));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { revertCheckpoint: "revertCheckpoint" },
  environmentThreadDetails: {
    stateAtom: () => detailAtom,
    historyAtom: () => historyAtom,
    quietThreadAtom: () => quietThreadAtom,
  },
}));
vi.mock("../../lib/composerImages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/composerImages")>()),
  createRestoredComposerAttachment: async (input: {
    uri: string;
    attachment: { name: string };
  }) => ({
    ...input.attachment,
    id: `restored-${++mocks.ids}`,
    fileUri: `file:///documents/${input.attachment.name}`,
    previewUri: input.uri,
  }),
  removePersistedComposerAttachmentFile: async (uri: string) => void mocks.deleted.push(uri),
}));

vi.mock("expo-file-system", () => ({
  Directory: class {
    create() {}
  },
  File: class {
    exists = false;
    create() {}
    moveSync() {}
    write() {}
  },
  Paths: { document: { uri: "file:///documents" } },
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { threadComposerErrorsAtom } from "../../state/thread-composer-error";
import {
  composerDraftsAtom,
  getComposerDraftSnapshot,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import type { RewindableMessage } from "../../state/thread-rewind";
import { type ThreadRewindControls, useThreadRewind } from "./useThreadRewind";
import { UserMessageActions } from "./UserMessageActions";

const environmentId = EnvironmentId.make("env");
const ref = { environmentId, threadId: v2ThreadId };
const draftKey = `${environmentId}:${v2ThreadId}`;
const providerThreadId = ProviderThreadId.make("provider-thread");
const navigation = { isFocused: () => true };
const composerEditorRef = { current: { focus: mocks.focus } as never };
const createAssetUrl = async () => AsyncResult.success({ relativeUrl: "/asset" });
const connectionAtom = Atom.make(Option.some({ httpBaseUrl: "https://host.test" }));
const historyAtom = Atom.make({ hasMoreHistory: false });

function thread(): OrchestrationV2ThreadProjection {
  const ordinals = [1, 2, 3, 4];
  return {
    ...v2Projection,
    thread: { ...v2Projection.thread, activeProviderThreadId: providerThreadId },
    providerThreads: [
      {
        id: providerThreadId,
        providerInstanceId: v2Projection.thread.modelSelection.instanceId,
        providerSessionId: ProviderSessionId.make("session"),
        appThreadId: v2ThreadId,
        ownerNodeId: null,
        lastRunOrdinal: 4,
      },
    ],
    runs: ordinals.map((ordinal) => ({
      id: RunId.make(`run-${ordinal}`),
      threadId: v2ThreadId,
      ordinal,
      status: "completed",
      activeAttemptId: RunAttemptId.make(`attempt-${ordinal}`),
      providerInstanceId: v2Projection.thread.modelSelection.instanceId,
      requestedAt: v2Projection.updatedAt,
      startedAt: v2Projection.updatedAt,
      completedAt: v2Projection.updatedAt,
    })),
    providerTurns: ordinals.map((ordinal) => ({
      id: `turn-${ordinal}`,
      runAttemptId: `attempt-${ordinal}`,
      ordinal: 1,
      providerThreadId,
    })),
    checkpoints: [0, ...ordinals].map((ordinal) => ({
      id: CheckpointId.make(`checkpoint-${ordinal}`),
      scopeId: CheckpointScopeId.make("root"),
      runId: ordinal === 0 ? null : RunId.make(`run-${ordinal}`),
      ordinalWithinScope: ordinal,
      appRunOrdinal: ordinal === 0 ? null : ordinal,
      status: "ready",
      files: [],
      capturedAt: v2Projection.updatedAt,
    })),
    visibleTurnItems: ordinals.map((ordinal) => {
      const row = v2MessageRow(`message-${ordinal}`, ordinal);
      return { ...row, item: { ...row.item, runId: RunId.make(`run-${ordinal}`) } };
    }),
  } as unknown as OrchestrationV2ThreadProjection;
}

const detailAtom = Atom.make({ data: Option.some(thread()) }).pipe(Atom.keepAlive);
const quietThreadAtom = Atom.make((get) => ({
  environmentId,
  projection: Option.getOrThrow(get(detailAtom).data),
}));

function setRuns(
  patch: (run: { readonly ordinal: number }) => object,
  lastRunOrdinal: number | null = 4,
) {
  const current = Option.getOrThrow(appAtomRegistry.get(detailAtom).data);
  appAtomRegistry.set(detailAtom, {
    data: Option.some({
      ...current,
      providerThreads: current.providerThreads.map((entry) => ({ ...entry, lastRunOrdinal })),
      runs: current.runs.map((run) => ({ ...run, ...patch(run) })),
    }),
  });
}

const mention = threadContextRecord(ref, "Release notes");
const file = (name: string) => ({
  type: "file" as const,
  id: name,
  name,
  mimeType: "text/plain",
  sizeBytes: 3,
});
const base = { version: 1 } as const;
const annotated = {
  id: "message-4" as MessageId,
  text: "Fix [app.ts:3](t3-context://v1/review-comment/comment-1) [Terminal 1:4](t3-context://v1/terminal/terminal-1) [Button](t3-context://v1/preview-annotation/annotation-1)",
  context: {
    version: 1,
    records: [
      { ...base, kind: "review-comment", contextId: "comment-1", text: "Keep it configurable." },
      { ...base, kind: "terminal", contextId: "terminal-1", text: "ls" },
      {
        ...base,
        kind: "preview-annotation",
        contextId: "annotation-1",
        screenshotContextId: "image-1",
      },
      { ...base, kind: "image", contextId: "image-1", attachmentId: "shot" },
    ],
  },
  attachments: [
    { type: "image", id: "shot", name: "shot.png", mimeType: "image/png", sizeBytes: 3 },
  ],
};
const messages: ReadonlyArray<RewindableMessage> = [
  { id: "message-1" as MessageId, text: "First" },
  {
    id: "message-2" as MessageId,
    text: `Compare with [Release notes](t3-context://v1/thread/${mention.contextId})`,
    context: { version: 1, records: [mention] },
    attachments: [
      file("server.log"),
      { type: "image", id: "shot", name: "shot.png", mimeType: "image/png", sizeBytes: 3 },
    ],
  },
  { id: "message-3" as MessageId, text: "", attachments: [file("only.log")] },
  annotated as unknown as RewindableMessage,
];

let root: Root;
let container: HTMLDivElement;
const seenControls: Array<ThreadRewindControls | null> = [];

function Harness(props: { readonly busy: boolean; readonly worktreePath: string | null }) {
  const { rewinding, controls } = useThreadRewind({
    ref,
    draftKey,
    worktreePath: props.worktreePath,
    connected: true,
    environmentLabel: "Mac",
    busy: props.busy,
    composerEditorRef,
  });
  seenControls.push(controls);
  return (
    <div data-rewinding={rewinding}>
      {messages.map((message) => (
        <section key={message.id} id={message.id}>
          <UserMessageActions
            text={message.text}
            onCopy={undefined}
            tintColor="black"
            edit={
              controls?.turnCounts.has(message.id)
                ? { disabled: controls.disabled, onPress: () => controls.onEdit(message) }
                : null
            }
          />
        </section>
      ))}
    </div>
  );
}

const render = (props: { busy?: boolean; worktreePath?: string | null } = {}) =>
  act(async () =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <Harness busy={props.busy ?? false} worktreePath={props.worktreePath ?? null} />
      </RegistryContext.Provider>,
    ),
  );
const editButton = (messageId: string) =>
  container.querySelector<HTMLButtonElement>(`#${messageId} [aria-label="Edit from here"]`);
const openConfirmation = async (messageId: string) => {
  await act(async () => editButton(messageId)!.click());
  return mocks.alert.mock.lastCall!;
};
const choose = (text: string) =>
  act(async () => {
    mocks.alert.mock.lastCall![2].find((button) => button.text === text)!.onPress!();
  });
const composerError = () =>
  appAtomRegistry.get(threadComposerErrorsAtom)[draftKey]?.message ?? null;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => callback());
  vi.clearAllMocks();
  mocks.deleted.length = 0;
  seenControls.length = 0;
  await waitForComposerDraftsLoaded();
  appAtomRegistry.set(composerDraftsAtom, {});
  appAtomRegistry.set(threadComposerErrorsAtom, {});
  appAtomRegistry.set(historyAtom, { hasMoreHistory: false });
  appAtomRegistry.set(detailAtom, { data: Option.some(thread()) });
  mocks.download.mockImplementation(async (input: { attachment: { name: string } }) => ({
    uri: `file:///cache/${input.attachment.name}`,
    dispose: () => {},
  }));
  mocks.revert.mockImplementation(async (value: { input: { turnCount: number } }) => {
    const { turnCount } = value.input;
    setRuns((run) => (run.ordinal > turnCount ? { status: "rolled_back" } : {}), turnCount || null);
    return AsyncResult.success(undefined);
  });
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => act(async () => root.unmount()));

it("rewinds and puts the message after the existing draft with its mention, image and document", async () => {
  setComposerDraftText(draftKey, "Half-written reply");
  await render();

  const [title, , buttons] = await openConfirmation("message-2");
  expect(title).toBe("Edit from here?");
  // The server restores files only in an isolated worktree.
  expect(buttons.map((button) => button.text)).toEqual(["Cancel", "Revert and keep changes"]);
  expect(mocks.revert).not.toHaveBeenCalled();

  await choose("Revert and keep changes");
  await vi.waitFor(() => expect(mocks.focus).toHaveBeenCalled());

  expect(mocks.revert).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: expect.objectContaining({
      threadId: v2ThreadId,
      turnCount: 1,
      restoreFiles: false,
      checkpointId: "checkpoint-1",
      scopeId: "root",
    }),
  });
  const draft = getComposerDraftSnapshot(draftKey);
  expect(draft.text.startsWith(`Half-written reply\n\n${messages[1]!.text} `)).toBe(true);
  expect(draft.attachments.map(({ type, name }) => [type, name])).toEqual([
    ["image", "shot.png"],
    ["file", "server.log"],
  ]);
  expect(draft.text).toContain("t3-context://v1/file/");
  expect(draft.context?.records.map((record) => record.kind)).toEqual(["thread", "file"]);
  expect(composerError()).toBeNull();
});

it("offers to undo files in a worktree and asks the server for it", async () => {
  await render({ worktreePath: "/worktree" });
  const [, body, buttons] = await openConfirmation("message-1");
  expect(body).toContain("“Revert files too” also undoes your own edits.");
  expect(buttons.map((button) => button.text)).toEqual([
    "Cancel",
    "Revert files too",
    "Revert and keep changes",
  ]);
  await choose("Revert files too");
  await vi.waitFor(() =>
    expect(mocks.revert).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({ turnCount: 0, restoreFiles: true }),
    }),
  );
  await vi.waitFor(() => expect(getComposerDraftSnapshot(draftKey).text).toBe("First"));
});

it("rewinds nothing when an attachment cannot be downloaded", async () => {
  setComposerDraftText(draftKey, "Half-written reply");
  mocks.download.mockImplementation(async (input: { attachment: { name: string } }) => {
    if (input.attachment.name === "server.log") throw new Error("Could not download it.");
    return { uri: "file:///cache/shot.png", dispose: () => {} };
  });
  await render();
  await openConfirmation("message-2");
  await choose("Revert and keep changes");
  await vi.waitFor(() => expect(composerError()).toBe("Could not download it."));

  expect(mocks.revert).not.toHaveBeenCalled();
  expect(getComposerDraftSnapshot(draftKey)).toMatchObject({
    text: "Half-written reply",
    attachments: [],
  });
  expect(mocks.deleted).toEqual([expect.stringMatching(/shot\.png$/)]);
  expect(editButton("message-2")!.disabled).toBe(false);
});

it("rewinds nothing when a turn starts while the confirmation is open", async () => {
  await render();
  await openConfirmation("message-2");
  await act(async () =>
    setRuns((run) => (run.ordinal === 4 ? { status: "running", completedAt: null } : {})),
  );
  await choose("Revert and keep changes");
  await vi.waitFor(() =>
    expect(composerError()).toBe("Interrupt the current turn before reverting checkpoints."),
  );
  expect(mocks.revert).not.toHaveBeenCalled();
});

it("shows the server's reason and leaves the draft alone when the rewind is refused", async () => {
  setComposerDraftText(draftKey, "Half-written reply");
  mocks.revert.mockResolvedValue(AsyncResult.fail(new Error("The provider could not roll back.")));
  await render();
  await openConfirmation("message-2");
  await choose("Revert and keep changes");
  await vi.waitFor(() => expect(composerError()).toBe("The provider could not roll back."));
  expect(getComposerDraftSnapshot(draftKey).text).toBe("Half-written reply");
  expect(mocks.deleted).toHaveLength(2);
  expect(mocks.focus).not.toHaveBeenCalled();
});

it("puts the message in the draft when the connection drops before the rewind is confirmed", async () => {
  setComposerDraftText(draftKey, "Half-written reply");
  mocks.revert.mockResolvedValue(
    AsyncResult.fail({ _tag: "RpcClientError", message: "socket closed" }),
  );
  await render();
  await openConfirmation("message-2");
  await choose("Revert and keep changes");
  await vi.waitFor(() => expect(composerError()).toMatch(/^Could not confirm the rewind\./));
  const draft = getComposerDraftSnapshot(draftKey);
  expect(draft.text.startsWith(`Half-written reply\n\n${messages[1]!.text} `)).toBe(true);
  expect(draft.attachments).toHaveLength(2);
  expect(mocks.deleted).toEqual([]);
  expect(mocks.focus).not.toHaveBeenCalled();
});

it("puts the message in the draft when the rewind takes too long to confirm", async () => {
  mocks.revert.mockResolvedValue(AsyncResult.success(undefined));
  await render();
  await openConfirmation("message-1");
  vi.useFakeTimers();
  try {
    await choose("Revert and keep changes");
    await act(() => vi.advanceTimersByTimeAsync(120_000));
  } finally {
    vi.useRealTimers();
  }
  expect(composerError()).toMatch(/^Could not confirm the rewind\./);
  expect(getComposerDraftSnapshot(draftKey).text).toBe("First");
  expect(editButton("message-1")!.disabled).toBe(false);
});

it("brings back code comments, terminal text and an annotation with its screenshot", async () => {
  await render();
  await openConfirmation("message-4");
  await choose("Revert and keep changes");
  await vi.waitFor(() => expect(mocks.focus).toHaveBeenCalled());
  const draft = getComposerDraftSnapshot(draftKey);
  expect(draft.text).toBe(annotated.text);
  const [shot] = draft.attachments;
  expect(draft.context?.records).toEqual([
    ...annotated.context.records.slice(0, 3),
    { ...annotated.context.records[3], attachmentId: shot!.id },
  ]);
});

it("disables editing while working or rewinding and hides it without a checkpoint", async () => {
  await render({ busy: true });
  expect(editButton("message-2")!.disabled).toBe(true);
  // Attachment-only messages have no copy menu, so the action stands on its own.
  expect(editButton("message-3")!.disabled).toBe(true);

  await act(async () => appAtomRegistry.set(historyAtom, { hasMoreHistory: true }));
  expect(editButton("message-1")).toBeNull();

  let settle = () => {};
  mocks.revert.mockReturnValue(
    new Promise((resolve) => {
      settle = () => resolve(AsyncResult.fail(new Error("Stopped")));
    }),
  );
  await render();
  await openConfirmation("message-3");
  await choose("Revert and keep changes");
  await vi.waitFor(() => expect(mocks.revert).toHaveBeenCalled());
  expect(container.firstElementChild!.getAttribute("data-rewinding")).toBe("true");
  expect(editButton("message-2")!.disabled).toBe(true);
  await act(async () => settle());
  await vi.waitFor(() => expect(editButton("message-2")!.disabled).toBe(false));
});

it("keeps one controls value while the thread changes without moving a target", async () => {
  await render();
  await act(async () => setRuns(() => ({ contextHandoffId: null })));
  await render();
  expect(new Set(seenControls).size).toBe(1);
});
