import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  composerDraftsAtom,
  scheduleUnusedComposerAttachmentCleanup,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { newTaskFlowKey, updateNewTaskFlowState } from "../threads/new-task-flow-state";
import { removeIncomingShareDraft, writeIncomingShareDraft } from "./incoming-share-storage";
import type { IncomingShareDraft } from "./incoming-share-model";
import {
  discardSharedImage,
  handedShareIdAtom,
  incomingShareImports,
  presentPendingIncomingShare,
  resumeSharedImage,
  startIncomingShareInbox,
} from "./IncomingShareProvider";

const fixture = vi.hoisted(() => ({
  route: { name: "Home", key: "root", params: {} as object },
  dispatch: vi.fn(),
  refresh: Promise.resolve(),
  shares: [] as IncomingShareDraft[],
}));

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("@react-navigation/native", () => ({
  CommonActions: { goBack: () => ({ type: "GO_BACK" }) },
  StackActions: {
    push: (name: string, params: object) => ({ type: "PUSH", payload: { name, params } }),
  },
}));
vi.mock("expo-constants", () => ({ default: {} }));
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-sharing", () => ({ getSharedPayloads: () => [], clearSharedPayloads: vi.fn() }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../lib/appState", () => ({ subscribeAppActive: () => () => {} }));
vi.mock("../../lib/rootNavigation", () => ({
  rootNavigationRef: {
    isReady: () => true,
    getRootState: () => ({ index: 0, routes: [fixture.route] }),
    dispatch: fixture.dispatch,
  },
}));
vi.mock("../../lib/coalescedRun", () => ({
  coalescedRun: (run: () => Promise<void>) => () => (fixture.refresh = run()),
}));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/projects", () => ({
  environmentProjects: {
    projectAtom: ({ projectId }: { projectId: string }) =>
      Atom.make({ isScratch: projectId === "scratch" }),
  },
}));
vi.mock("../../state/use-composer-drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/use-composer-drafts")>()),
  scheduleUnusedComposerAttachmentCleanup: vi.fn(),
  waitForComposerDraftsLoaded: vi.fn(async () => {}),
}));
vi.mock("./incoming-share-storage", () => ({
  loadIncomingShareDrafts: async () => fixture.shares,
  removeIncomingShareDraft: vi.fn(),
  writeIncomingShareDraft: vi.fn(),
}));

const project = {
  environmentId: EnvironmentId.make("mac"),
  projectId: ProjectId.make("app"),
  createdAt: "2026-10-22T00:00:00Z",
};
const screenshot = {
  schemaVersion: 1,
  id: "screenshot",
  createdAt: project.createdAt,
  text: "",
  attachments: [
    {
      id: "shared-image",
      type: "image",
      name: "screen.png",
      mimeType: "image/png",
      sizeBytes: 12,
      previewUri: "file:///screen.png",
      fileUri: "file:///screen.png",
    },
  ],
  warnings: [],
} as const;

function setup(draft: object, share: IncomingShareDraft = screenshot) {
  appAtomRegistry.reset();
  fixture.dispatch.mockClear();
  fixture.route = { name: "Thread", key: "thread", params: { draft } };
  fixture.shares = [share];
  return newTaskFlowKey(fixture.route)!;
}

it.each(["after", "before"] as const)(
  "defers an older share loaded %s the linked thread opens until the user returns Home",
  async (when) => {
    const id = `pending-${when}`;
    const flow = setup({ draftId: "new-task:other" }, { ...screenshot, id });
    const unrelated = fixture.route;
    fixture.route = { name: "ThreadLink", key: "verify", params: {} };
    if (when === "after") presentPendingIncomingShare();
    const stop = startIncomingShareInbox();
    if (when === "before") await fixture.refresh;
    fixture.route = { name: "Thread", key: "linked", params: { threadId: "linked" } };
    presentPendingIncomingShare();
    await fixture.refresh;
    fixture.route = unrelated;
    appAtomRegistry.set(composerDraftsAtom, {
      "new-task:other": { project, text: "mine", attachments: [] },
    });
    presentPendingIncomingShare();
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(appAtomRegistry.get(handedShareIdAtom(flow))).toBeNull();

    fixture.route = { name: "Home", key: "root", params: {} };
    presentPendingIncomingShare();
    presentPendingIncomingShare();
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "PUSH",
      payload: { name: "NewTaskProject", params: { incomingShareId: id } },
    });
    stop();
  },
);

it("allows a new share after a link without importing the deferred image", async () => {
  setup({}, { ...screenshot, id: "deferred" });
  fixture.route = { name: "ThreadLink", key: "verify", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  fixture.route = { name: "Thread", key: "linked", params: { threadId: "linked" } };
  presentPendingIncomingShare();
  expect(fixture.dispatch).not.toHaveBeenCalled();
  fixture.shares.unshift({ ...screenshot, id: "fresh", createdAt: "2026-10-23T00:00:00Z" });
  const refresh = startIncomingShareInbox();
  await fixture.refresh;
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "PUSH",
    payload: { name: "NewTaskProject", params: { incomingShareId: "fresh" } },
  });
  refresh();
  stop();
});

it("resumes a dismissed screenshot once, only on request and never into the open draft", async () => {
  const id = "resume-image";
  const flow = setup({ draftId: "new-task:other" }, { ...screenshot, id });
  const other = fixture.route;
  fixture.route = { name: "Home", key: "root", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  const picker = {
    type: "PUSH",
    payload: { name: "NewTaskProject", params: { incomingShareId: id } },
  };
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith(picker);
  fixture.dispatch.mockClear();
  fixture.route = { name: "NewTaskProject", key: "picker", params: { incomingShareId: id } };
  presentPendingIncomingShare();
  fixture.route = { name: "Home", key: "root", params: {} };
  presentPendingIncomingShare();
  const refresh = startIncomingShareInbox();
  await fixture.refresh;
  resumeSharedImage("an-older-image");
  fixture.route = { name: "ThreadLink", key: "verify", params: {} };
  resumeSharedImage(id);
  expect(fixture.dispatch).not.toHaveBeenCalled();

  fixture.route = other;
  appAtomRegistry.set(composerDraftsAtom, {
    "new-task:other": { project, text: "keep", attachments: [] },
  });
  presentPendingIncomingShare();
  resumeSharedImage(id);
  resumeSharedImage(id);
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith(picker);
  expect(appAtomRegistry.get(handedShareIdAtom(flow))).toBeNull();
  fixture.route = { name: "NewTaskProject", key: "picker", params: { incomingShareId: id } };
  presentPendingIncomingShare();
  fixture.route = other;
  presentPendingIncomingShare();
  expect(appAtomRegistry.get(handedShareIdAtom(flow))).toBeNull();
  expect(fixture.dispatch).toHaveBeenCalledTimes(1);
  refresh();
  stop();
});

it("keeps every dismissed image closed when discarding a newer share", async () => {
  const first = { ...screenshot, id: "earlier" };
  const second = { ...screenshot, id: "later", createdAt: "2026-11-01T08:00:00Z" };
  setup({}, first);
  fixture.route = { name: "Home", key: "root", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  fixture.shares = [second, first];
  const refresh = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  expect(fixture.dispatch).toHaveBeenCalledTimes(2);
  vi.mocked(removeIncomingShareDraft).mockImplementationOnce(async () => {
    fixture.shares = [first];
  });
  await discardSharedImage(second);
  presentPendingIncomingShare();
  expect(fixture.dispatch).toHaveBeenCalledTimes(2);
  resumeSharedImage(first.id);
  expect(fixture.dispatch).toHaveBeenCalledTimes(3);
  expect(fixture.dispatch).toHaveBeenLastCalledWith({
    type: "PUSH",
    payload: { name: "NewTaskProject", params: { incomingShareId: first.id } },
  });
  refresh();
  stop();
});

it("can resume or discard the older of two dismissed images without reopening the newer one", async () => {
  const first = { ...screenshot, id: "first-held" };
  const second = { ...screenshot, id: "second-held", createdAt: "2026-11-01T08:00:00Z" };
  setup({}, first);
  fixture.route = { name: "Home", key: "root", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  fixture.shares = [second, first];
  const refresh = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  fixture.dispatch.mockClear();
  resumeSharedImage(first.id);
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "PUSH",
    payload: { name: "NewTaskProject", params: { incomingShareId: first.id } },
  });
  fixture.route = { name: "NewTaskProject", key: "p", params: { incomingShareId: first.id } };
  presentPendingIncomingShare();
  fixture.route = { name: "Home", key: "root", params: {} };
  presentPendingIncomingShare();
  vi.mocked(removeIncomingShareDraft)
    .mockClear()
    .mockImplementationOnce(async () => {
      fixture.shares = [second];
    });
  await discardSharedImage(first, second);
  expect(removeIncomingShareDraft).toHaveBeenCalledExactlyOnceWith(first.id);
  expect(fixture.dispatch).toHaveBeenCalledOnce();
  resumeSharedImage(second.id);
  expect(fixture.dispatch).toHaveBeenCalledTimes(2);
  refresh();
  stop();
});

it("lets an explicit resume open the picker beside a verified link without attaching to it", async () => {
  const id = "link-held";
  setup({}, { ...screenshot, id });
  fixture.route = { name: "Home", key: "root", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  fixture.dispatch.mockClear();
  fixture.route = { name: "ThreadLink", key: "verify", params: {} };
  presentPendingIncomingShare();
  resumeSharedImage(id);
  fixture.route = { name: "Thread", key: "linked", params: { threadId: "linked" } };
  presentPendingIncomingShare();
  expect(fixture.dispatch).not.toHaveBeenCalled();
  resumeSharedImage(id);
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "PUSH",
    payload: { name: "NewTaskProject", params: { incomingShareId: id } },
  });
  stop();
});

it("explains a stale confirmation when a newer share arrives before Discard", async () => {
  const image = { ...screenshot, id: "waiting" };
  setup({}, image);
  fixture.route = { name: "Home", key: "root", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  vi.mocked(removeIncomingShareDraft).mockClear();
  vi.mocked(Dialog.alert).mockClear();
  fixture.shares = [{ ...image, id: "new", createdAt: "2026-12-01T08:00:00Z" }, image];
  const refresh = startIncomingShareInbox();
  await fixture.refresh;
  await discardSharedImage(image);
  expect(removeIncomingShareDraft).not.toHaveBeenCalled();
  expect(Dialog.alert).toHaveBeenCalledExactlyOnceWith(
    "The pending share changed. Nothing was discarded.",
  );
  refresh();
  stop();
});

it("prevents a second discard or resume while removing the local copy", async () => {
  const image = { ...screenshot, id: "discarding" };
  setup({}, image);
  fixture.route = { name: "Home", key: "root", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  fixture.dispatch.mockClear();
  vi.mocked(removeIncomingShareDraft)
    .mockClear()
    .mockImplementationOnce(async () => {
      fixture.shares = [];
    });
  const discard = discardSharedImage(image);
  resumeSharedImage(image.id);
  await discardSharedImage(image);
  await discard;
  expect(removeIncomingShareDraft).toHaveBeenCalledExactlyOnceWith(image.id);
  expect(scheduleUnusedComposerAttachmentCleanup).toHaveBeenCalledWith(image.attachments);
  expect(fixture.dispatch).not.toHaveBeenCalled();
  stop();
});

it("ignores late discard confirmations after a picker reopens", async () => {
  const image = { ...screenshot, id: "in-review" };
  setup({}, image);
  fixture.route = { name: "Home", key: "root", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  resumeSharedImage(image.id);
  vi.mocked(removeIncomingShareDraft).mockClear();
  await discardSharedImage(image);
  expect(removeIncomingShareDraft).not.toHaveBeenCalled();
  stop();
});

it("requires a project before staging a screenshot after a cold start", async () => {
  setup({}, { ...screenshot, id: "cold" });
  fixture.route = { name: "Home", key: "root", params: {} };
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "PUSH",
    payload: { name: "NewTaskProject", params: { incomingShareId: "cold" } },
  });
  stop();
});

it.each([
  { kind: "Home", draft: { project, bot: { id: "bot", home: true } } },
  { kind: "scratch", draft: { project: { ...project, projectId: ProjectId.make("scratch") } } },
])(
  "offers a separate project for a screenshot over a saved $kind draft",
  async ({ kind, draft }) => {
    const id = `screenshot-${kind}`;
    const flow = setup({ draftId: ["new-task:home"] }, { ...screenshot, id });
    const home = { ...draft, text: "private", attachments: [] };
    vi.mocked(waitForComposerDraftsLoaded).mockImplementationOnce(async () => {
      appAtomRegistry.set(composerDraftsAtom, { "new-task:home": home });
    });
    const stop = startIncomingShareInbox();
    await fixture.refresh;
    expect(appAtomRegistry.get(handedShareIdAtom(flow))).toBeNull();
    expect(fixture.dispatch).toHaveBeenCalledWith({
      type: "PUSH",
      payload: { name: "NewTaskProject", params: { incomingShareId: id } },
    });
    fixture.route = {
      name: "NewTaskProject",
      key: "picker",
      params: { incomingShareId: id },
    };
    presentPendingIncomingShare();
    fixture.route = {
      name: "Thread",
      key: "thread",
      params: { draft: { draftId: ["new-task:home"] } },
    };
    presentPendingIncomingShare();
    presentPendingIncomingShare();
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(appAtomRegistry.get(handedShareIdAtom(flow))).toBeNull();
    expect(appAtomRegistry.get(composerDraftsAtom)["new-task:home"]).toEqual(home);
    fixture.route = {
      name: "Thread",
      key: "other",
      params: { draft: { draftId: "new-task:project" } },
    };
    const otherFlow = newTaskFlowKey(fixture.route)!;
    appAtomRegistry.set(composerDraftsAtom, {
      "new-task:project": { project, text: "keep", attachments: [] },
    });
    presentPendingIncomingShare();
    expect(appAtomRegistry.get(handedShareIdAtom(otherFlow))).toBeNull();
    stop();
  },
);

it("hands the image to a normal bot project draft and respects cancellation after a failed reserve", async () => {
  const flow = setup({ projectId: "scratch" }, { ...screenshot, id: "project-share" });
  updateNewTaskFlowState(flow, { draftKey: "new-task:app" });
  appAtomRegistry.set(composerDraftsAtom, {
    "new-task:app": { project, text: "mine", attachments: [], bot: { id: "bot", home: false } },
  });
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  presentPendingIncomingShare();
  expect(appAtomRegistry.get(handedShareIdAtom(flow))).toBe("project-share");
  expect(fixture.dispatch).not.toHaveBeenCalled();

  vi.mocked(writeIncomingShareDraft).mockRejectedValueOnce(new Error("storage full"));
  const target = {
    flowKey: flow,
    routeKey: fixture.route.key,
    draftKey: "new-task:app",
    destination: { environmentId: project.environmentId, projectId: project.projectId },
    shareId: "project-share",
  };
  appAtomRegistry.get(incomingShareImports.phaseAtom(target));
  await incomingShareImports.settled(target);
  await incomingShareImports.cancel(target);
  fixture.route = { name: "Home", key: "root", params: {} };
  presentPendingIncomingShare();
  expect(fixture.dispatch.mock.calls).toEqual([[expect.objectContaining({ type: "GO_BACK" })]]);
  stop();
});

it("resumes the draft that saved the share before a restart, never a copy on another host", async () => {
  const id = "staged";
  const destination = { environmentId: project.environmentId, projectId: project.projectId };
  const flow = setup({ draftId: "new-task:other" }, { ...screenshot, id, destination });
  const saved = {
    project,
    text: "mine",
    attachments: screenshot.attachments,
    importedShareIds: [id],
  };
  const other = { ...saved, project: { ...project, environmentId: EnvironmentId.make("other") } };
  vi.mocked(waitForComposerDraftsLoaded).mockImplementationOnce(async () => {
    appAtomRegistry.set(composerDraftsAtom, {
      "new-task:other": other,
      "new-task:original": saved,
    });
  });
  const stop = startIncomingShareInbox();
  await fixture.refresh;
  expect(appAtomRegistry.get(handedShareIdAtom(flow))).toBeNull();
  expect(fixture.dispatch).toHaveBeenCalledWith(
    expect.objectContaining({
      payload: {
        detail: {
          name: "Thread",
          params: { draft: { draftId: "new-task:original", incomingShareId: id } },
        },
      },
    }),
  );
  stop();
});
