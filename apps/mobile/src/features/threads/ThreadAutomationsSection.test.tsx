import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type ScheduledTask,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  query: {} as { data: unknown; error: string | null },
  canOperate: true,
  calls: [] as unknown[],
  alerts: [] as unknown[],
  answer: null as unknown,
}));
const { Children, Press } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  Press: (props: { accessibilityLabel: string; onPress?: () => void; children?: ReactNode }) => (
    <button data-label={props.accessibilityLabel} onClick={props.onPress}>
      {props.children}
    </button>
  ),
}));

vi.mock("react-native", () => ({ View: Children, Pressable: Press }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => state.canOperate }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (...alert: unknown[]) => state.alerts.push(alert),
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <Press accessibilityLabel={label} onPress={onPress} />
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: Children }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: {
    actions: ReadonlyArray<{ id: string; title: string; attributes?: { disabled?: boolean } }>;
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) =>
    props.actions.map(({ id, title, attributes }) => (
      <button
        key={id}
        data-action={title}
        disabled={attributes?.disabled}
        onClick={() => props.onPressAction({ nativeEvent: { event: id } })}
      />
    )),
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => state.query }));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => state.canOperate }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    scheduledTasksLive: () => "tasks",
    setScheduledTaskEnabled: "enable",
    runScheduledTaskNow: { permissionAtom: () => Atom.make(true) },
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => (target: { input: unknown }) => {
    state.calls.push([command === "enable" ? "enable" : "run", target.input]);
    return state.answer;
  },
}));

import { ThreadAutomationsSection } from "./ThreadAutomationsSection";

const threadId = ThreadId.make("thread");
const task = (id: string, overrides: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: ScheduledTaskId.make(id),
  title: id,
  prompt: "Check the build",
  projectId: ProjectId.make("project"),
  threadId,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
  schedule: { type: "interval", everyMs: 3_600_000 },
  workspaceStrategy: { type: "root" },
  runtimeMode: "full-access",
  interactionMode: "default",
  enabled: true,
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  createdBy: "user",
  creationSource: "web",
  runCount: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});
const show = (...tasks: ScheduledTask[]) => {
  state.query = { data: { tasks }, error: null };
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(state, {
    canOperate: true,
    calls: [],
    alerts: [],
    answer: Promise.resolve(AsyncResult.success(undefined)),
  });
});

async function mount() {
  const opened: string[] = [];
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <ThreadAutomationsSection
        environmentId={EnvironmentId.make("environment")}
        threadId={threadId}
        onEdit={(edited) => opened.push(edited.id)}
        onManage={() => opened.push("settings")}
      />,
    ),
  );
  const find = (selector: string) => container.querySelector<HTMLButtonElement>(selector);
  return {
    container,
    opened,
    text: () => [...container.querySelectorAll("p")].map((line) => line.textContent),
    action: (title: string) => find(`[data-action="${title}"]`),
    choose: (title: string) => act(async () => find(`[data-action="${title}"]`)!.click()),
    press: (label: string) => act(async () => find(`[data-label="${label}"]`)!.click()),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("lists only the tasks that post into this thread", async () => {
  show(
    task("Hourly"),
    task("Paused", { enabled: false }),
    task("Elsewhere", { threadId: ThreadId.make("other") }),
    task("New thread each run", { threadId: null }),
  );
  await using section = await mount();
  expect(section.text()).toEqual(["Hourly", "Every hour", "Paused", "Every hour · Paused"]);
});

it("shows nothing without tasks, and says when they can't be loaded", async () => {
  show(task("Elsewhere", { threadId: null }));
  await using empty = await mount();
  expect(empty.container.childElementCount).toBe(0);

  state.query = { data: null, error: "Server unavailable" };
  await using failed = await mount();
  expect(failed.text()).toEqual(["Could not load automations: Server unavailable"]);
});

it("pauses, resumes, runs and opens a task", async () => {
  show(task("Hourly"));
  await using section = await mount();
  await section.choose("Pause");
  await section.choose("Run now");
  await section.press("Edit Hourly");
  await section.press("Manage scheduled tasks");
  show(task("Hourly", { enabled: false }));
  await using paused = await mount();
  await paused.choose("Resume");
  expect(state.calls).toEqual([
    ["enable", { id: "Hourly", enabled: false }],
    ["run", { id: "Hourly" }],
    ["enable", { id: "Hourly", enabled: true }],
  ]);
  expect(section.opened).toEqual(["Hourly", "settings"]);
});

it("offers only what the task and this connection allow", async () => {
  show(task("Webhook", { schedule: { type: "webhook", secret: "secret" } as never }));
  await using webhook = await mount();
  expect(webhook.action("Run now")).toBeNull();
  expect(webhook.action("Pause")!.disabled).toBe(false);

  show(task("Running", { lastRunStatus: "running" }));
  await using running = await mount();
  expect(running.action("Run now")!.disabled).toBe(true);
  expect(running.action("Pause")!.disabled).toBe(false);

  state.canOperate = false;
  show(task("Hourly"));
  await using viewer = await mount();
  expect(viewer.action("Run now")!.disabled).toBe(true);
  expect(viewer.action("Pause")!.disabled).toBe(true);
  expect(viewer.action("Edit")!.disabled).toBe(false);
});

it("takes one action at a time, and says why one failed", async () => {
  let finish = (_result: unknown) => {};
  state.answer = new Promise((resolve) => (finish = resolve));
  show(task("Hourly"));
  await using section = await mount();
  await section.choose("Run now");
  expect(section.action("Pause")!.disabled).toBe(true);

  await act(async () =>
    finish(AsyncResult.failure(Cause.fail(new Error("The project was removed.")))),
  );
  expect(state.alerts).toEqual([["Could not run automation", "The project was removed."]]);
  expect(section.action("Pause")!.disabled).toBe(false);
});
