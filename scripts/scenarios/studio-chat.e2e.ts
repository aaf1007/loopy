/// <reference lib="dom" />
import { expect } from "e2e";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  ORCHESTRATION_V2_WS_METHODS,
  WS_METHODS,
  type OrchestrationV2ThreadLaunchInput,
  type StudioGraph,
  type StudioStep,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

function step(
  kind: StudioStep["kind"],
  id: string,
  name: string,
  x: number,
  y: number,
  patch: Partial<StudioStep> = {},
): StudioStep {
  return {
    kind,
    id,
    name,
    text: name,
    first: "",
    second: "",
    detail: "",
    position: { x, y },
    ...patch,
  };
}
const review: StudioGraph = {
  nodes: [
    step("approval", "gate", "Review request", 0, 0, {
      text: "Start the work?",
      first: "Proceed",
      second: "Decline",
    }),
    step("agent", "work", "Write a summary", -150, 188),
    step("stop", "skip", "Skip this request", 150, 188),
  ],
  links: [
    { from: "gate", to: "work", port: "first" },
    { from: "gate", to: "skip", port: "second" },
  ],
};
test(
  "Studio gates chat before the first turn and honors an explicit opt-out",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.setViewport({ width: 1360, height: 880 });
    const project = await t3.project("Studio chat");
    const thread = await t3.thread({ project, title: "Review chat", messages: ["first"] });
    const client = () => rpcClient(T3_HOME, app.baseUrl ?? "");
    const projection = (id: string) =>
      runPromise(
        Effect.gen(function* () {
          const rpc = yield* client();
          return yield* rpc[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
            threadId: ThreadId.make(id),
          });
        }).pipe(Effect.scoped),
      );
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const choice = button("Choose workflow");
    const choose = async (name: string) => {
      await choice.tap();
      const entry = screen.getByRole("menuitem", name, { exact: true });
      await entry.waitFor();
      if (name === "Another review") await app.screenshot("choices");
      await entry.tap();
    };
    const send = async (request: string) => {
      const composer = screen.getByRole("textbox");
      await composer.fill(request);
      await composer.press("Enter");
    };
    await t3.open(thread);
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    const first = await projection(thread.threadId);
    const projectId = ProjectId.make(first.thread.projectId);
    const original = await runPromise(
      Effect.gen(function* () {
        const rpc = yield* client();
        const { workflowsEnabled, defaultModelSelection } = yield* rpc["server.getSettings"]({});
        return { workflowsEnabled, defaultModelSelection };
      }).pipe(Effect.scoped),
    );
    try {
      await runPromise(
        Effect.gen(function* () {
          const rpc = yield* client();
          yield* rpc["server.updateSettings"]({
            patch: {
              workflowsEnabled: true,
              defaultModelSelection: {
                instanceId: ProviderInstanceId.make("devReplay"),
                model: "multi-turn",
              },
            },
          });
          for (const [id, name] of [
            ["review", "Review first"],
            ["backup", "Another review"],
          ] as const) {
            const result = yield* rpc[WS_METHODS.studioWrite]({
              projectId,
              id,
              name,
              revision: 0,
              change: { type: "save", format: 2, graph: review },
            });
            expect(result.status).toBe("saved");
          }
          yield* rpc[WS_METHODS.studioChoose]({
            projectId,
            choice: { type: "workflow", id: "review" },
          });
        }).pipe(Effect.scoped),
      );
      await expect(choice).toContainText("Review first");
      await app.screenshot("default");
      await choose("Another review");
      await expect(choice).toContainText("Another review");
      await send("Summarize these changes");
      await button("Proceed").waitFor();
      const waiting = await projection(thread.threadId);
      expect(waiting.runs.length).toBe(first.runs.length);
      expect(waiting.messages.filter((m) => m.text === "Summarize these changes")).toHaveLength(1);
      await app.screenshot("waiting");
      expect(
        waiting.visibleTurnItems.flatMap(({ item }) =>
          item.type === "user_message" ? [item.text] : [],
        ),
      ).toEqual(["first", "Summarize these changes"]);
      expect(
        await browser.evaluate(() =>
          Array.from(document.querySelectorAll("[data-user-message-bubble]"))
            .map((element) => element.textContent?.trim() ?? "")
            .map((value) => (value.includes("Summarize these changes") ? "request" : "other")),
        ),
      ).toEqual(["other", "request"]);
      await t3.open(thread);
      await expect(choice).toContainText("Another review");
      await button("Proceed").tap();
      await expect(screen.getByRole("link", "View workflow run")).toContainText("Done");
      const done = await projection(thread.threadId);
      expect(done.runs).toHaveLength(first.runs.length + 1);
      expect(
        done.messages.some(
          (m) => m.text.includes("Write a summary") && m.text.includes("Summarize these changes"),
        ),
      ).toBe(true);
      await app.screenshot("completed");
      await choose("No workflow");
      await expect(choice).toContainText("No workflow");
      await t3.open(thread);
      await expect(choice).toContainText("No workflow");
      await app.screenshot("opt-out");
      await send("A normal conversation");
      await expect
        .poll(async () => (await projection(thread.threadId)).runs.length)
        .toBe(first.runs.length + 2);
      await choose("Use project default");
      await expect(choice).toContainText("Review first");
      await t3.open();
      await expect(choice).toContainText("Review first");
      await send("Review a new conversation");
      await button("Decline").waitFor();
      const draft = await browser.evaluate(
        () =>
          document.querySelector("[data-studio-thread]")?.getAttribute("data-studio-thread") ?? "",
      );
      expect(draft).toBeTruthy();
      expect(draft).not.toBe(thread.threadId);
      expect((await projection(draft)).runs).toHaveLength(0);
      await app.screenshot("draft");
      await expect(screen.getByText("Thinking", { exact: true })).not.toBeVisible();
      await button("Decline").tap();
      await expect(screen.getByRole("link", "View workflow run")).toContainText("Done");
      expect((await projection(draft)).runs).toHaveLength(0);
    } finally {
      await runPromise(
        Effect.gen(function* () {
          const rpc = yield* client();
          yield* rpc["server.updateSettings"]({ patch: original });
        }).pipe(Effect.scoped),
      );
    }
  },
);

test(
  "Studio preserves a worktree request across retries and a different thread choice",
  WEB,
  async ({ t3, app, browser, screen }) => {
    await browser.setViewport({ width: 1360, height: 880 });
    const project = await t3.project("Studio retries", {
      "notes.txt": "Reference for the release",
    });
    const seed = await t3.thread({ project, title: "Existing", messages: ["first"] });
    const use = <A, E>(
      call: (rpc: Effect.Success<ReturnType<typeof rpcClient>>) => Effect.Effect<A, E>,
    ) =>
      runPromise(Effect.flatMap(rpcClient(T3_HOME, app.baseUrl ?? ""), call).pipe(Effect.scoped));
    const projection = (threadId: ThreadId) =>
      use((rpc) => rpc[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({ threadId }));
    const existing = await projection(ThreadId.make(seed.threadId));
    const projectId = ProjectId.make(existing.thread.projectId);
    const threadId = ThreadId.make("studio-reconnect-draft");
    const original = await use((rpc) => rpc["server.getSettings"]({}));
    const id = "review";
    const draft: OrchestrationV2ThreadLaunchInput = {
      commandId: CommandId.make("studio-reconnect-open"),
      threadId,
      projectId,
      title: "Review in isolation",
      modelSelection: { instanceId: ProviderInstanceId.make("devReplay"), model: "multi-turn" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "worktree", baseRef: "main" },
      initialMessage: {
        messageId: MessageId.make("studio-reconnect-first"),
        text: "Review the release",
        attachments: [],
      },
    };
    const save = (graph: StudioGraph, revision: number) =>
      use((rpc) =>
        rpc[WS_METHODS.studioWrite]({
          projectId,
          id,
          name: "Review on this branch",
          revision,
          change: { type: "save", format: 2, graph },
        }),
      );
    const launch = () => use((rpc) => rpc[ORCHESTRATION_V2_WS_METHODS.launchThread](draft));
    const command = {
      type: "message.dispatch",
      threadId,
      commandId: CommandId.make("studio-reconnect-send"),
      messageId: MessageId.make("studio-reconnect-second"),
      text: "For the next draft",
      attachments: [],
      createdBy: "user",
      creationSource: "web",
      dispatchMode: { type: "start_immediately" },
    } as const;
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const details = screen.getByRole("link", "View workflow run");
    try {
      await use((rpc) => rpc["server.updateSettings"]({ patch: { workflowsEnabled: true } }));
      const broken: StudioGraph = {
        nodes: [
          ...review.nodes,
          step("instructions", "guide", "Project guidance", 120, 0, { sourcePath: "AGENTS.md" }),
        ],
        links: [...review.links, { from: "guide", to: "work", port: "guidance" }],
      };
      expect((await save(broken, 0)).status).toBe("saved");
      await use((rpc) =>
        rpc[WS_METHODS.studioChoose]({ projectId, choice: { type: "workflow", id } }),
      );
      const blocked = await use((rpc) =>
        rpc[ORCHESTRATION_V2_WS_METHODS.launchThread](draft).pipe(Effect.flip),
      );
      expect(blocked.message).toContain("guidance");
      await use((rpc) =>
        rpc[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({ threadId }).pipe(Effect.flip),
      );
      expect((await save(review, 1)).status).toBe("saved");
      const first = await launch();
      expect(first.projection.thread.worktreePath).toBeTruthy();
      expect(first.projection.thread.worktreePath).not.toBe(project);
      expect(first.projection.runs).toHaveLength(0);
      await t3.open({ threadId });
      await button("Decline").waitFor();
      await use((rpc) =>
        rpc[WS_METHODS.studioChoose]({ projectId, threadId, choice: { type: "none" } }),
      );
      await expect(button("Choose workflow")).toContainText("No workflow");
      const replay = await launch();
      expect(replay.resumed).toBe(true);
      expect(replay.projection.thread.worktreePath).toBe(first.projection.thread.worktreePath);
      expect(replay.projection.messages).toHaveLength(1);
      const conflict = await use((rpc) =>
        rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command).pipe(Effect.flip),
      );
      expect(conflict.message).toContain("current workflow");
      await app.screenshot("worktree");
      await details.tap();
      const runId = new URL(await browser.url()).searchParams.get("run")!;
      expect(runId).toBeTruthy();
      await use((rpc) => rpc[WS_METHODS.workflowsCancel]({ runId }));
      await t3.open({ threadId });
      await expect(details).toContainText("Cancelled");
      await use((rpc) => rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command));
      await expect.poll(async () => (await projection(threadId)).runs.length).toBe(1);
      await use((rpc) =>
        rpc[WS_METHODS.studioChoose]({ projectId, threadId, choice: { type: "default" } }),
      );
      await expect(button("Choose workflow")).toContainText("Review on this branch");
      await use((rpc) => rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand](command));
      const after = await projection(threadId);
      expect(after.runs).toHaveLength(1);
      expect(after.messages.filter((m) => m.text === command.text)).toHaveLength(1);
      await expect(details).toContainText("Cancelled");
      await expect(button("Proceed")).not.toBeVisible();
      await expect.poll(async () => (await projection(threadId)).runs[0]?.status).toBe("completed");
      const composer = screen.getByRole("textbox");
      await composer.fill("Summarize the attached notes");
      await browser.locator('input[type="file"][multiple]').setInputFiles(project + "/notes.txt");
      await screen.getByText("notes.txt", { exact: false }).waitFor();
      await composer.press("Enter");
      await button("Proceed").waitFor();
      const waiting = await projection(threadId);
      expect(waiting.runs).toHaveLength(1);
      const request = waiting.messages.find((m) => m.text.includes("Summarize the attached notes"));
      expect(request?.attachments).toHaveLength(1);
      await app.screenshot("attachments");
      await button("Proceed").tap();
      await expect(details).toContainText("Done");
      const completed = await projection(threadId);
      const prompt = completed.messages.find((m) => m.context?.studioStep === "Write a summary");
      expect(prompt?.attachments).toEqual(request?.attachments);
      expect(prompt?.context?.records).toEqual(request?.context?.records ?? []);
      expect(completed.runs).toHaveLength(2);
      await use((rpc) =>
        rpc[WS_METHODS.studioWrite]({
          projectId,
          id,
          name: "Review on this branch",
          revision: 2,
          change: { type: "archive" },
        }),
      );
      await expect(button("Choose workflow")).toContainText("Workflow unavailable");
      const refused = await use((rpc) =>
        rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
          ...command,
          commandId: CommandId.make("studio-archived"),
          messageId: MessageId.make("studio-archived"),
        }).pipe(Effect.flip),
      );
      expect(refused.message).toContain("unavailable");
      expect((await projection(threadId)).runs).toHaveLength(2);
    } finally {
      await use((rpc) =>
        rpc["server.updateSettings"]({ patch: { workflowsEnabled: original.workflowsEnabled } }),
      );
    }
  },
);
