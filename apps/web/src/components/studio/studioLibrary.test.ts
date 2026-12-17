import {
  ProjectId,
  ProviderInstanceId,
  type StudioDocument,
  type StudioWriteInput,
  type StudioWriteResult,
} from "@t3tools/contracts";
import { it, expect, vi } from "vite-plus/test";
import { createNode, edit, emptyHistory } from "./studio.logic";
import { StudioLibrary, type StoragePort } from "./studioLibrary";

const projectId = ProjectId.make("one");
const a: StudioDocument = {
  id: "a",
  name: "First",
  graph: emptyHistory.present,
  revision: 1,
  updatedAt: 0,
  archived: false,
  format: 1,
};
const b = { ...a, id: "b", name: "Second" };
function saved(input: StudioWriteInput): StudioWriteResult {
  return {
    status: "saved",
    summary: {
      id: input.id,
      name: input.name,
      revision: input.revision + 1,
      updatedAt: 1,
      archived: input.change.type === "archive",
    },
  };
}
function library(write: StoragePort["write"], docs = [a, b]) {
  return new StudioLibrary(projectId, {
    write,
    list: async () => docs,
    get: async (id) => docs.find((d) => d.id === id) ?? null,
  });
}
function add(book: StudioLibrary, id: string, name: string) {
  const { history } = book.document(id)!;
  book.edit(
    id,
    edit(history, { type: "add", node: createNode("agent", name, { x: 0, y: 0 }) }).history,
  );
}
it("keeps declaring the loaded format after the last step model is cleared", async () => {
  const write = vi.fn<StoragePort["write"]>().mockImplementation(async (input) => saved(input));
  const model = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
  const step = createNode("agent", "Review", { x: 0, y: 0 });
  const chosen: StudioDocument = {
    ...a,
    format: 3,
    graph: { nodes: [{ ...step, settings: { kind: "agent", fresh: false, model } }], links: [] },
  };
  const book = library(write, [chosen, b]);
  await book.refresh("a");
  const { history } = book.document("a")!;
  const cleared = { kind: "agent", fresh: false } as const;
  book.edit("a", edit(history, { type: "configure", id: step.id, settings: cleared }).history);
  await book.flush("a");
  expect(write.mock.calls[0]?.[0].change).toMatchObject({ type: "save", format: 3 });
});
it("publishes stable snapshots across edits and lost save confirmations", async () => {
  const book = library(async () => null);
  const empty = book.snapshot();
  expect(book.snapshot()).toBe(empty);
  add(book, "", "Draft");
  const edited = book.snapshot();
  expect(empty.docs.get("")?.history.present.nodes).toHaveLength(0);
  expect(edited.docs.get("")?.history.present.nodes).toHaveLength(1);
  await book.create("", "First");
  expect(edited.creations.has("")).toBe(false);
  expect(book.snapshot().creations.get("")?.name).toBe("First");
  book.discard("");
  expect(book.snapshot().creations.has("")).toBe(false);
});
it("acknowledges only the submitted snapshot and keeps writes scoped through a switch", async () => {
  const pending = Promise.withResolvers<StudioWriteResult>();
  const write = vi
    .fn<StoragePort["write"]>()
    .mockImplementationOnce(() => pending.promise)
    .mockImplementation(async (input) => saved(input));
  const book = library(write);
  await book.refresh("a");
  add(book, "a", "one");
  const saving = book.flush("a");
  add(book, "a", "two");
  await book.refresh("b");
  expect(write).toHaveBeenCalledTimes(1);
  pending.resolve(saved(write.mock.calls[0]![0]));
  await saving;
  expect(write.mock.calls.map(([i]) => [i.id, i.revision])).toEqual([
    ["a", 1],
    ["a", 2],
  ]);
  expect(book.document("a")?.history.present.nodes).toHaveLength(2);
  expect(book.document("b")?.history.present.nodes).toHaveLength(0);
  expect(book.pending()).toBe(false);
});
it("retries a lost create with the same ID and preserves history only for the first save", async () => {
  const write = vi
    .fn<StoragePort["write"]>()
    .mockResolvedValueOnce(null)
    .mockImplementation(async (input) => saved(input));
  const book = library(write);
  add(book, "", "draft");
  expect((await book.create("", " My workflow ")).status).toBe("failed");
  add(book, "", "another");
  const result = await book.create("", "My workflow");
  if (result.status !== "saved") throw new Error(result.status);
  expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
  expect(result.summary.name).toBe("My workflow");
  expect(book.document(result.summary.id)?.history.past).toHaveLength(2);
  expect(book.document("")?.history.present.nodes).toHaveLength(0);
  const copy = await book.create(result.summary.id, "Copy");
  if (copy.status !== "saved") throw new Error(copy.status);
  expect(copy.summary.id).not.toBe(result.summary.id);
  expect(book.document(copy.summary.id)?.history.past).toHaveLength(0);
  expect(book.pending()).toBe(false);
});
it("pauses stale saves and protects local edits when a workflow is archived elsewhere", async () => {
  const docs = [a];
  const write = vi
    .fn<StoragePort["write"]>()
    .mockResolvedValueOnce({ status: "conflict" })
    .mockImplementation(async (input) => saved(input));
  const book = library(write, docs);
  await book.refresh("a");
  add(book, "a", "local");
  docs[0] = { ...a, revision: 2, archived: true };
  await book.flush("a");
  await book.refresh("a");
  add(book, "a", "more");
  await book.flush("a");
  expect(write).toHaveBeenCalledTimes(1);
  expect(book.document("a")?.issue).toBe("conflict");
  expect(book.pending()).toBe(true);
  expect((await book.create("a", "Recovered")).status).toBe("saved");
  expect(book.document("a")).toBeUndefined();
  expect(book.pending()).toBe(false);
});
it("coalesces a burst of edits, retries an uncertain write before newer edits, then saves an undo", async () => {
  const write = vi
    .fn<StoragePort["write"]>()
    .mockResolvedValueOnce(null)
    .mockImplementation(async (input) => saved(input));
  const book = library(write);
  await book.refresh("a");
  for (let n = 0; n < 50; n++) add(book, "a", String(n));
  await book.flush("a");
  expect(write).toHaveBeenCalledTimes(1);
  book.edit("a", edit(book.document("a")!.history, { type: "reset" }).history);
  await book.retry("a");
  expect(write.mock.calls[0]).toEqual(write.mock.calls[1]);
  expect(write.mock.calls[2]?.[0]).toMatchObject({ revision: 2, change: { graph: { nodes: [] } } });
  book.edit("a", edit(book.document("a")!.history, { type: "undo" }).history);
  await book.flush("a");
  expect(write.mock.calls[3]?.[0]).toMatchObject({ revision: 3 });
  expect(book.document("a")?.history.present.nodes).toHaveLength(50);
});

it("finishes opening B when A commits while B is still loading", async () => {
  const loading = Promise.withResolvers<StudioDocument>();
  const saving = Promise.withResolvers<StudioWriteResult>();
  const book = new StudioLibrary(projectId, {
    list: async () => [a, b],
    get: async (id) => (id === "b" ? loading.promise : a),
    write: () => saving.promise,
  });
  await book.refresh("a");
  add(book, "a", "changed");
  const first = book.flush("a");
  const second = book.refresh("b");
  saving.resolve({ status: "saved", summary: { ...a, revision: 2 } });
  await first;
  loading.resolve(b);
  await second;
  expect(book.document("b")?.summary?.name).toBe("Second");
  expect(book.items?.find((item) => item.id === "a")?.revision).toBe(2);
});

it("allows a corrected graph to save after validation failed", async () => {
  const write = vi
    .fn<StoragePort["write"]>()
    .mockResolvedValueOnce({ status: "invalid" })
    .mockImplementation(async (input) => saved(input));
  const book = library(write);
  await book.refresh("a");
  add(book, "a", "oversize");
  await book.flush("a");
  expect(book.document("a")?.issue).toBe("invalid");
  add(book, "a", "corrected");
  await book.flush("a");
  expect(book.pending()).toBe(false);
});

it("preserves newer changes made after losing a conflict copy acknowledgement", async () => {
  const write = vi
    .fn<StoragePort["write"]>()
    .mockResolvedValueOnce({ status: "conflict" })
    .mockResolvedValueOnce(null)
    .mockImplementation(async (input) => saved(input));
  const book = library(write);
  await book.refresh("a");
  add(book, "a", "local");
  await book.flush("a");
  await book.create("a", "Recovered");
  add(book, "a", "another edit");
  const copy = await book.create("a", "Recovered");
  if (copy.status !== "saved") throw new Error(copy.status);
  expect(book.document(copy.summary.id)?.history.present.nodes).toHaveLength(2);
  expect(book.document(copy.summary.id)?.history.past).toHaveLength(0);
  expect(book.pending()).toBe(false);
});
