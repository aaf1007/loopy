import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, type Atom } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { makeThreadShellFixture } from "../../test-fixtures";

const state = vi.hoisted(() => ({
  operable: new Set<string>(),
  failures: new Map<string, "rejected" | "interrupted">(),
  requests: [] as string[],
  archivedRefreshes: [] as string[],
  confirms: [] as { title: string; onConfirm: () => void; onCancel: () => void }[],
  alerts: [] as { title: string; message: string | undefined }[],
}));

vi.mock("expo-haptics", () => ({
  impactAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string, message?: string) => state.alerts.push({ title, message }),
  confirm: (dialog: (typeof state.confirms)[number]) => state.confirms.push(dialog),
}));
vi.mock("../archive/useArchivedThreadSnapshots", () => ({
  refreshArchivedThreadsForEnvironment: (environmentId: string) =>
    state.archivedRefreshes.push(environmentId),
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: (environmentId: string) => state.operable.has(environmentId),
}));
vi.mock("../../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentServerConfigsAtom: Atom.make(new Map()).pipe(Atom.keepAlive) };
});
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => command,
}));
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentThreadShells: { threadShellsAtom: Atom.make([]).pipe(Atom.keepAlive) },
    threadEnvironment: Object.fromEntries(
      ["settle", "snooze", "unpin", "regenerateTitle", "delete"].map((action) => [
        action,
        async (request: { environmentId: string; input: { threadId: string } }) => {
          state.requests.push(`${action} ${request.environmentId}:${request.input.threadId}`);
          const failure = state.failures.get(request.input.threadId);
          if (failure === "interrupted") return AsyncResult.failure(Cause.interrupt());
          return failure === "rejected"
            ? AsyncResult.failure(Cause.fail(new Error("Server rejected it")))
            : AsyncResult.success(undefined);
        },
      ]),
    ),
  };
});

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import {
  endThreadSelection,
  startThreadSelection,
  threadSelectionAtom,
  toggleThreadSelected,
} from "./thread-selection";
import { bulkThreadTargets, useBulkThreadActions } from "./useBulkThreadActions";

const laptop = EnvironmentId.make("laptop");
const server = EnvironmentId.make("server");
const key = (thread: EnvironmentThreadShell) => scopedThreadKey(thread.environmentId, thread.id);
const makeThread = (
  environmentId: EnvironmentId,
  id: string,
  input: Partial<EnvironmentThreadShell> = {},
) => makeThreadShellFixture({ environmentId, id: ThreadId.make(id), title: id, ...input });

const a = makeThread(laptop, "a");
const b = makeThread(laptop, "b");
const c = makeThread(server, "c");

function select(...threads: EnvironmentThreadShell[]) {
  appAtomRegistry.set(
    environmentThreadShells.threadShellsAtom as Atom.Writable<readonly EnvironmentThreadShell[]>,
    threads,
  );
  startThreadSelection(key(threads[0]!));
  for (const thread of threads.slice(1)) toggleThreadSelected(key(thread));
  return new Set(threads.map(key));
}
const selected = () => appAtomRegistry.get(threadSelectionAtom);

beforeEach(() => {
  state.operable = new Set([laptop, server]);
  state.failures = new Map();
  state.requests = [];
  state.archivedRefreshes = [];
  state.confirms = [];
  state.alerts = [];
  endThreadSelection();
  appAtomRegistry.set(
    environmentServerConfigsAtom as unknown as Atom.Writable<ReadonlyMap<EnvironmentId, object>>,
    new Map([
      [laptop, {}],
      [server, {}],
    ]),
  );
});

describe("bulk delete", () => {
  it("asks once for every environment, then ends the selection and drops the drafts", async () => {
    const draft = { text: "unsent", attachments: [] };
    appAtomRegistry.set(composerDraftsAtom, { [key(a)]: draft, "laptop:kept": draft });
    const done = useBulkThreadActions()({ type: "delete" }, select(a, b, c));

    expect(state.confirms.map((dialog) => dialog.title)).toEqual(["Delete 3 threads?"]);
    expect(state.requests).toEqual([]);
    state.confirms[0]!.onConfirm();
    await done;

    expect(state.requests).toEqual(["delete laptop:a", "delete laptop:b", "delete server:c"]);
    expect(state.archivedRefreshes).toEqual([laptop, server]);
    expect(Object.keys(appAtomRegistry.get(composerDraftsAtom))).toEqual(["laptop:kept"]);
    expect(state.alerts).toEqual([]);
    expect(selected()).toBeNull();
  });

  it("changes nothing when the question is cancelled", async () => {
    const keys = select(a, b);
    const done = useBulkThreadActions()({ type: "delete" }, keys);
    state.confirms[0]!.onCancel();
    await done;

    expect(state.requests).toEqual([]);
    expect(selected()).toEqual(keys);
  });

  it("checks access again after the question, and reports every failure in one alert", async () => {
    state.failures.set("a", "rejected");
    const done = useBulkThreadActions()({ type: "delete" }, select(a, b, c));
    state.operable.delete(server);
    state.confirms[0]!.onConfirm();
    await done;

    expect(state.requests).toEqual(["delete laptop:a", "delete laptop:b"]);
    expect(state.alerts).toEqual([
      { title: "Could not delete 2 of 3 threads", message: "Server rejected it" },
    ]);
    expect(selected()).toEqual(new Set([key(a), key(c)]));
  });
});

describe("bulk settle", () => {
  it("leaves out threads that are settled already", async () => {
    const settled = makeThread(server, "settled", { settledOverride: "settled" });
    await useBulkThreadActions()({ type: "settle" }, select(a, settled));

    expect(state.requests).toEqual(["settle laptop:a"]);
    expect(state.confirms).toEqual([]);
    expect(selected()).toBeNull();
  });

  it("keeps an interrupted thread selected without an alert", async () => {
    state.failures.set("b", "interrupted");
    await useBulkThreadActions()({ type: "settle" }, select(a, b));

    expect(state.alerts).toEqual([]);
    expect(selected()).toEqual(new Set([key(b)]));
  });

  it("does not reopen a selection the user left while it ran", async () => {
    state.failures.set("b", "rejected");
    const done = useBulkThreadActions()({ type: "settle" }, select(a, b));
    endThreadSelection();
    await done;

    expect(state.alerts).toHaveLength(1);
    expect(selected()).toBeNull();
  });
});

it("offers snooze only when every selected thread can be snoozed", () => {
  const options = {
    loadedEnvironmentIds: new Set([laptop, server]),
    now: "2026-12-01T00:00:00.000Z",
  };
  const waiting = makeThread(laptop, "waiting", { hasPendingApprovals: true });

  expect(bulkThreadTargets([a, c], options).snooze).toEqual([a, c]);
  expect(bulkThreadTargets([a, waiting], options).snooze).toEqual([]);
  expect(
    bulkThreadTargets([a, c], { ...options, loadedEnvironmentIds: new Set([laptop]) }).snooze,
  ).toEqual([]);
});
