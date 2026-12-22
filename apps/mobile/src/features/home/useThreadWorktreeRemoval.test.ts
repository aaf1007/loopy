import { makeThreadShellFixture } from "../../test-fixtures";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthSourceControlWriteScope,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import type { ConfirmDialogRequest } from "../../components/ui/Dialog.types";

const state = vi.hoisted(() => ({
  shells: [] as EnvironmentThreadShell[],
  settings: null as unknown,
  canWrite: true,
  occupants: null as unknown,
  files: [] as { path: string }[],
  removeResult: null as unknown,
  answer: "confirm" as "confirm" | "cancel",
  calls: [] as string[],
  dialogs: [] as ConfirmDialogRequest[],
  alerts: [] as (string | undefined)[],
}));

vi.mock("../../components/ui/Dialog", () => ({
  alert: (_title: string, message?: string) => state.alerts.push(message),
  confirm: (dialog: ConfirmDialogRequest) => {
    state.dialogs.push(dialog);
    if (state.answer === "confirm") dialog.onConfirm();
    else dialog.onCancel?.();
  },
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: (atom: string) =>
      atom === "configs"
        ? new Map([["env", { settings: state.settings, shellThreadFamilies: true }]])
        : atom === "connected"
          ? ["env"]
          : atom === "project"
            ? { id: "project", environmentId: "env", workspaceRoot: "/repo" }
            : state.shells,
  },
}));
vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: { worktreeThreadIds: "occupants" },
}));
vi.mock("../../state/presentation", () => ({ connectedEnvironmentIdsAtom: "connected" }));
vi.mock("../../state/projects", () => ({ environmentProjects: { projectAtom: () => "project" } }));
vi.mock("../../state/server", () => ({ environmentServerConfigsAtom: "configs" }));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: (_id: string, scope: string) =>
    scope === AuthSourceControlWriteScope && state.canWrite,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: { threadShellsAtom: "shells" },
  threadEnvironment: { stopSession: "stop" },
}));
vi.mock("../../state/vcs", () => ({
  vcsEnvironment: { refreshStatus: "status", removeWorktree: "remove" },
}));
vi.mock("../../state/use-atom-query-runner", () => ({
  useAtomQueryRunner: () => async () => state.occupants,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => async (request: { input: object }) => {
    if (command === "status") {
      return AsyncResult.success({
        hasWorkingTreeChanges: state.files.length > 0,
        workingTree: { files: state.files },
      });
    }
    state.calls.push(`${command} ${Object.values(request.input).join(" ")}`);
    return command === "remove" ? state.removeResult : AsyncResult.success(undefined);
  },
}));

import { useThreadWorktreeRemoval } from "./useThreadWorktreeRemoval";

function shell(id: string, input: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return makeThreadShellFixture({
    id: ThreadId.make(id),
    title: id,
    environmentId: EnvironmentId.make("env"),
    projectId: ProjectId.make("project"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "model" },
    worktreePath: "/wt/feature",
    ...input,
  });
}
const thread = shell("thread");
const occupied = (...ids: string[]) => AsyncResult.success({ threadIds: ids });
const offer = () => useThreadWorktreeRemoval()(thread);

beforeEach(() => {
  Object.assign(state, {
    shells: [thread],
    settings: DEFAULT_SERVER_SETTINGS,
    canWrite: true,
    occupants: occupied("thread"),
    files: [],
    removeResult: AsyncResult.success(undefined),
    answer: "confirm",
    calls: [],
    dialogs: [],
    alerts: [],
  });
});

it("removes the worktree once the thread is gone, and says what would be lost", async () => {
  state.files = ["1", "2", "3", "4", "5", "6"].map((path) => ({ path }));
  const remove = await offer();
  expect(state.dialogs[0]?.message).toContain("feature");
  expect(state.dialogs[0]?.message).toContain("uncommitted changes in 6 files");
  expect(state.dialogs[0]?.message).toContain("and 1 more");
  expect(state.calls).toEqual([]);
  await remove?.();
  expect(state.calls).toEqual(["remove /repo /wt/feature true"]);
  expect(state.alerts).toEqual([]);
});

it("keeps the worktree when asked to", async () => {
  state.answer = "cancel";
  expect(await offer()).toBeNull();
  expect(state.dialogs).toHaveLength(1);
});

it.each([
  ["another listed thread uses it", () => state.shells.push(shell("other"))],
  ["the server knows another thread there", () => (state.occupants = occupied("thread", "child"))],
  [
    "the server's list cannot be read",
    () => (state.occupants = AsyncResult.failure(Cause.fail(new Error("offline")))),
  ],
  ["this connection cannot change source control", () => (state.canWrite = false)],
  [
    "the server removes it by itself",
    () => {
      state.settings = {
        ...DEFAULT_SERVER_SETTINGS,
        storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeOnDelete: true },
      };
    },
  ],
])("does not ask when %s", async (_name, arrange) => {
  arrange();
  expect(await offer()).toBeNull();
  expect(state.dialogs).toEqual([]);
});

it("does not count the side chats that are deleted with the thread", async () => {
  state.shells.push(
    shell("side", {
      lineage: { ...thread.lineage, parentThreadId: thread.id, sideChat: true },
    }),
  );
  state.occupants = occupied("thread", "side");
  expect(await offer()).not.toBeNull();
});

it("says when the worktree could not be removed", async () => {
  state.removeResult = AsyncResult.failure(Cause.fail(new Error("Locked")));
  await (
    await offer()
  )?.();
  expect(state.alerts).toEqual(["Could not remove feature. Locked"]);
});
