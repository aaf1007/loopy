import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ImplementationReview,
  type ImplementationReviewer,
  ImplementationReviewError,
  type ImplementationReviewPreview,
  NodeId,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
  ThreadId,
} from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import {
  claudeReviewDestination,
  textGeneratorReviewDestination,
} from "@t3tools/shared/implementationReview";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";

const state = vi.hoisted(() => ({
  settings: undefined as unknown,
  providers: undefined as unknown,
  preview: vi.fn<(request: unknown) => Promise<unknown>>(),
  start: vi.fn<(request: unknown) => Promise<unknown>>(),
  stop: vi.fn<(request: unknown) => Promise<unknown>>(),
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make({ environment: { capabilities: { implementationReviews: true } } });
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: (() => config) as never,
      settingsValueAtom: (() => state.settings) as never,
      providersValueAtom: (() => state.providers) as never,
      listTextGeneratorModels: {
        run: () => Effect.succeed({ models: [{ id: "meta/llama-5", name: "Llama 5" }] }),
      },
    } as never,
  };
});
vi.mock(import("../../state/review"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    ...(await original()),
    reviewEnvironment: {
      implementationReviewPreview: "preview",
      startImplementationReview: { permissionAtom: () => allowed },
      stopImplementationReview: "stop",
    } as never,
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: unknown) =>
    command === "preview" ? state.preview : command === "stop" ? state.stop : state.start) as never,
}));
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useThreadShell: (() => ({ source: { projectId: "project" } })) as never,
}));

import { environmentThreadDetails } from "../../state/threads";
import { ImplementationReviewControl } from "./ImplementationReviewControl";
import { V2LifecycleRow } from "./V2LifecycleRow";

const environmentId = EnvironmentId.make("laptop");
const threadId = ThreadId.make("parent");
const taskId = NodeId.make("task");
const codex = ProviderInstanceId.make("codex");
const claude = ProviderInstanceId.make("claudeAgent");
const reviewer: ImplementationReviewer = {
  instanceId: claude,
  model: "claude-review",
  destination: claudeReviewDestination({}).id,
};
const router = ProviderInstanceId.make("router");
const routerAt = (path: string): ServerSettings["textGenerators"] => ({
  [router]: {
    kind: "openaiCompatible",
    label: "Router",
    baseUrl: `https://router.test/${path}`,
    apiKey: "",
    enabled: true,
  },
});
const routerDestination = (path: string) =>
  textGeneratorReviewDestination(routerAt(path)[router]!).id;

const provider = (instanceId: ProviderInstanceId, displayName: string, model: string) =>
  ({
    instanceId,
    driver: ProviderDriverKind.make(instanceId),
    displayName,
    enabled: true,
    installed: true,
    version: "test",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-22T00:00:00.000Z",
    models: [{ slug: model, name: model, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  }) as ServerProvider;

const preview: ImplementationReviewPreview = {
  blocker: null,
  snapshot: { id: "a1b2c3d4e5", files: 2, additions: 12, deletions: 3, bytes: 2048 },
  files: [
    { path: "src/counter.ts", additions: 10, deletions: 3 },
    { path: "src/new.ts", additions: 2, deletions: 0 },
  ],
  sharedCheckout: false,
  taskBytes: 120,
};

const review = (fields: Partial<ImplementationReview>): ImplementationReview => ({
  attemptId: "attempt",
  trigger: "automatic",
  reviewer,
  status: "clean",
  snapshot: preview.snapshot!,
  requestedAt: "2026-12-22T00:00:00.000Z",
  completedAt: "2026-12-22T00:01:00.000Z",
  ...fields,
});

const now = DateTime.makeUnsafe("2026-12-22T00:00:00.000Z");
const taskWith = (value: ImplementationReview | undefined): OrchestrationV2Subagent => ({
  id: taskId,
  threadId,
  runId: null,
  parentNodeId: NodeId.make("parent-root"),
  origin: "app_owned",
  createdBy: "agent",
  driver: ProviderDriverKind.make("codex"),
  providerInstanceId: codex,
  providerThreadId: null,
  childThreadId: ThreadId.make("child"),
  nativeTaskRef: null,
  prompt: "Fix the counter",
  title: "Fix the counter",
  model: "gpt-5.5",
  role: "implementation",
  status: "completed",
  result: "Done.",
  startedAt: now,
  completedAt: now,
  updatedAt: now,
  ...(value === undefined ? {} : { review: value }),
});

async function setup(
  options: {
    readonly review?: ImplementationReview;
    readonly preview?: ImplementationReviewPreview;
    readonly providers?: ReadonlyArray<ServerProvider>;
    readonly approved?: boolean;
    readonly textGenerators?: ServerSettings["textGenerators"];
  } = {},
) {
  const registry = AtomRegistry.make();
  const settings = Atom.make<ServerSettings>({
    ...DEFAULT_SERVER_SETTINGS,
    textGenerators: options.textGenerators ?? {},
    projectSettingsOverrides: options.approved
      ? { [ProjectId.make("project")]: { implementationReviewModelSelection: reviewer } }
      : {},
  }).pipe(Atom.keepAlive);
  state.settings = settings;
  state.providers = Atom.make(
    options.providers ?? [
      provider(codex, "Codex", "gpt-5.5"),
      provider(claude, "Claude", reviewer.model),
    ],
  );
  state.preview.mockReset().mockResolvedValue(AsyncResult.success(options.preview ?? preview));
  state.start.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.stop.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  const content = (value: ImplementationReview | undefined) => (
    <RegistryContext value={registry}>
      <ImplementationReviewControl parentRef={{ environmentId, threadId }} task={taskWith(value)} />
    </RegistryContext>
  );
  const screen = await render(content(options.review));
  return Object.assign(screen, {
    moveRouter: (path: string) =>
      act(() =>
        registry.set(settings, { ...registry.get(settings), textGenerators: routerAt(path) }),
      ),
    show: (value: ImplementationReview) => screen.rerender(content(value)),
  });
}

const button = (name: string | RegExp) => page.getByRole("button", { name });
const input = { threadId, taskId };

describe("implementation review control", () => {
  it("shows what goes to whom and shares it only on request", async () => {
    await using screen = await setup();
    await userEvent.click(button("Review changes"));
    await expect.element(page.getByText("src/counter.ts")).toBeVisible();
    await expect.element(page.getByText(/^2 changed files/)).toBeVisible();
    // Nobody is chosen for the user, and the provider that wrote the changes is not on offer.
    await expect.element(button("Share and review")).toBeDisabled();
    await userEvent.click(button("Reviewer"));
    await expect.element(page.getByRole("option", { name: /gpt-5.5/ })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("option", { name: /claude-review/ }));
    expect(state.start).not.toHaveBeenCalled();

    await userEvent.click(button("Share with Claude and review"));
    expect(state.start).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { ...input, reviewer, snapshotId: "a1b2c3d4e5" },
    });

    await screen.show(review({ status: "running", completedAt: null }));
    await userEvent.click(button("Stop review"));
    expect(state.stop).toHaveBeenCalledExactlyOnceWith({ environmentId, input });
  });

  it("lists findings with their priority and place, and says when they are out of date", async () => {
    await using _screen = await setup({
      review: review({
        status: "findings",
        stale: true,
        findings: [
          {
            priority: "critical",
            path: "src/counter.ts",
            line: 8,
            title: "Loses the last count",
            detail: "The loop stops early.",
          },
          { priority: "low", path: "src/new.ts", line: null, title: "Unclear name", detail: "" },
        ],
      }),
    });
    await userEvent.click(button("2 review findings · out of date"));
    const items = page.getByRole("region", { name: "Latest review" }).getByRole("listitem");
    await expect
      .element(items.nth(0))
      .toHaveTextContent("CriticalLoses the last countsrc/counter.ts:8The loop stops early.");
    await expect.element(items.nth(1)).toHaveTextContent("LowUnclear namesrc/new.ts");
    await expect.element(page.getByText(/this result may no longer apply/)).toBeVisible();
    await expect.element(page.getByText(/^Snapshot a1b2c3d4: 2 files/)).toBeVisible();
    // A rerun offers the last reviewer again.
    await expect.element(button("Share with Claude and review")).toBeVisible();
  });

  it.each([
    [review({ status: "clean" }), "No review findings", null],
    [
      review({ status: "failed", reason: "reviewer_failed", detail: "Usage limit reached." }),
      "Review failed",
      "Usage limit reached.",
    ],
    [
      review({ status: "unavailable", reason: "too_large" }),
      "Review unavailable",
      "These changes are too large to review in one piece.",
    ],
    [
      review({ status: "unsupported", reason: "reviewer_unsupported" }),
      "Reviewer not supported",
      "This provider cannot prove that it reviews without tools.",
    ],
    [
      review({ status: "skipped", reason: "skipped_by_user" }),
      "Review skipped",
      "You skipped this review.",
    ],
    [review({ status: "canceled" }), "Review stopped", null],
  ] as const)("tells one outcome from another: %#", async (value, label, reason) => {
    await using _screen = await setup({ review: value });
    await userEvent.click(button(label));
    const latest = page.getByRole("region", { name: "Latest review" });
    await expect.element(latest.getByRole("heading")).toHaveTextContent(label);
    if (reason !== null) await expect.element(latest.getByText(reason)).toBeVisible();
  });

  it("lets a waiting review be skipped before anything is shared", async () => {
    await using _screen = await setup({ review: review({ status: "waiting", completedAt: null }) });
    await userEvent.click(button("Review waiting"));
    await expect.element(page.getByText(/Nothing has been shared yet/)).toBeVisible();
    expect(state.preview).not.toHaveBeenCalled();
    await userEvent.click(button("Skip review"));
    expect(state.stop).toHaveBeenCalledExactlyOnceWith({ environmentId, input });
  });

  it("shares only with an address the user accepted, though it changes in front of them", async () => {
    await using screen = await setup({
      providers: [provider(codex, "Codex", "gpt-5.5")],
      textGenerators: routerAt("token-one/v1"),
    });
    await userEvent.click(button("Review changes"));
    await userEvent.click(button("Reviewer"));
    await userEvent.click(page.getByRole("option", { name: /Llama 5/ }));
    const share = button("Share with Router and review");
    await expect.element(share).toBeEnabled();
    const [first, second] = [routerDestination("token-one/v1"), routerDestination("token-two/v1")];
    await expect
      .element(page.getByText(`Sends to router.test (${first.slice(0, 8)}).`))
      .toBeVisible();

    await screen.moveRouter("token-two/v1");
    await expect.element(button("Share and review")).toBeDisabled();
    await expect
      .element(page.getByRole("alert").getByText(/^Router sends to/))
      .toHaveTextContent(
        `Router sends to router.test (${second.slice(0, 8)}), which is not the address you approved. Nothing is shared until you accept it.`,
      );
    // The path can hold a credential, so only the code tells the two addresses apart.
    expect(document.body.textContent).not.toContain("token-");

    await userEvent.click(button("Accept address"));
    await userEvent.click(share);
    expect(state.start).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: {
        ...input,
        reviewer: { instanceId: router, model: "meta/llama-5", destination: second },
        snapshotId: "a1b2c3d4e5",
      },
    });
  });

  it("explains why no provider can review", async () => {
    await using _screen = await setup({ providers: [provider(codex, "Codex", "gpt-5.5")] });
    await userEvent.click(button("Review changes"));
    await expect.element(page.getByText(/^No other provider can review this task/)).toBeVisible();
    await expect.element(button(/^Share/)).not.toBeInTheDocument();
  });

  it("explains why the changes cannot be reviewed", async () => {
    await using _screen = await setup({
      approved: true,
      preview: { ...preview, blocker: "binary_files", snapshot: null, files: [] },
    });
    await userEvent.click(button("Review changes"));
    await expect.element(page.getByText(/include binary files/)).toBeVisible();
    await expect.element(button(/^Share/)).not.toBeInTheDocument();
  });

  it("shows the changes again when they moved on before they were shared", async () => {
    await using _screen = await setup({ approved: true });
    state.start.mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(new ImplementationReviewError({ reason: "snapshot_changed" })),
      ),
    );
    await userEvent.click(button("Review changes"));
    state.preview.mockResolvedValueOnce(
      AsyncResult.success({
        ...preview,
        snapshot: { ...preview.snapshot!, id: "newer" },
        files: [{ path: "src/later.ts", additions: 1, deletions: 0 }],
      }),
    );
    await userEvent.click(button("Share with Claude and review"));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("The changes moved on. Check them again before you share them.");
    await expect.element(page.getByText("src/later.ts")).toBeVisible();
    await userEvent.click(button("Share with Claude and review"));
    expect(state.start).toHaveBeenLastCalledWith({
      environmentId,
      input: { ...input, reviewer, snapshotId: "newer" },
    });
  });

  it("sits beside the task's row in the conversation without opening its thread", async () => {
    await using _setup = await setup();
    const task = taskWith(review({ status: "clean" }));
    using _threadAtom = vi
      .spyOn(environmentThreadDetails, "threadAtom")
      .mockReturnValue(Atom.make({ projection: { subagents: [task] } }) as never);
    const onOpenThread = vi.fn();
    await using screen = await render(
      <V2LifecycleRow
        item={
          {
            type: "subagent",
            id: "item",
            threadId,
            subagentId: taskId,
            providerInstanceId: codex,
            driver: task.driver,
            origin: "app_owned",
            title: "Fix the counter",
            status: "completed",
            result: "Done.",
            startedAt: null,
            completedAt: null,
            childThreadId: task.childThreadId,
          } as unknown as OrchestrationV2TurnItem
        }
        environmentId={environmentId}
        runs={[]}
        onOpenThread={onOpenThread}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "No review findings" }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(onOpenThread).not.toHaveBeenCalled();
  });
});
