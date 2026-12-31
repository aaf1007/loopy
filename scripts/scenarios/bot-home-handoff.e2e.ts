/// <reference lib="dom" />
import { expect } from "e2e";
import {
  ORCHESTRATION_V2_WS_METHODS as orchestration,
  ProviderInstanceId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { T3_HOME } from "../e2e.config.ts";
import { test, WEB, runPromise, rpcClient } from "./t3.ts";

const settings = Schema.Record(Schema.String, Schema.Unknown);
const schema = Schema.fromJsonString(settings);
const decodeProviders = Schema.decodeUnknownEffect(settings);

const prepare = Effect.fn("scenario.handoffProvider")(function* (url: string, seed: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const local = yield* rpcClient(T3_HOME, url);
  const {
    thread: { projectId },
  } = yield* local[orchestration.getThreadProjection]({ threadId: ThreadId.make(seed) });
  const file = path.join(T3_HOME, "userdata/settings.json");
  const original = yield* fs.readFileString(file);
  const parsed = yield* Schema.decodeEffect(schema)(original);
  const providerInstances = yield* decodeProviders(parsed.providerInstances);
  const instanceId = ProviderInstanceId.make("home-fixture");
  const updated = {
    ...parsed,
    providerInstances: {
      ...providerInstances,
      [instanceId]: {
        driver: "acpRegistry",
        displayName: "Home fixture",
        enabled: true,
        config: {
          source: "local",
          commandPath: yield* HostProcess.ExecutablePath,
          commandArgs: [path.join(import.meta.dirname, "fixtures/home-handoff.mjs"), projectId],
        },
      },
    },
  };
  yield* fs.writeFileString(file, yield* Schema.encodeEffect(schema)(updated));
  return { projectId, instanceId, restore: fs.writeFileString(file, original) };
}, Effect.scoped);

test(
  "Home asks before a provider handoff and returns to the exact bot after Code",
  WEB,
  async ({ t3, screen, browser, app }) => {
    const project = await t3.project("Shop");
    const seed = await t3.thread({ project, title: "Existing release", messages: ["Review cart"] });
    const url = app.baseUrl ?? "";
    const state = await runPromise(prepare(url, seed.threadId));
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const composer = browser.locator('[data-testid="composer-editor"]');
    const locationId = () =>
      browser.evaluate(() => decodeURIComponent(location.pathname.split("/").at(-1)!));
    const submit = async (message: string) => {
      await composer.fill(message);
      await expect(composer).toContainText(message);
      await expect(button("Submit message")).toBeEnabled();
      await button("Submit message").click();
    };
    const request = "Ask Shop to review the cart labels.";
    const rows = screen.getByRole("button", /^Check the cart labels,/);
    try {
      await browser.setViewport({ width: 1370, height: 860 });
      await t3.open(seed);
      await runPromise(
        Effect.gen(function* () {
          const local = yield* rpcClient(T3_HOME, url);
          yield* local[WS_METHODS.botsWrite]({
            type: "create",
            profile: {
              name: "Scout",
              avatar: "Scout",
              modelSelection: { instanceId: state.instanceId, model: "home" },
              soul: "Help with planning.",
              memoryMode: "manual",
              grants: [],
              enabled: true,
            },
          });
        }).pipe(Effect.scoped),
      );
      await button("Open Scout Home").click();
      await button("Chat tools").click();
      await screen.getByRole("menuitem", "Profile & model").click();
      await screen.getByRole("button", /^Provider/).click();
      await screen.getByRole("menuitem", "More composer controls").click();
      await button("Home test").waitFor();
      await button("Scout details").waitFor();
      await submit("Plan a launch in Home.");
      await screen
        .getByText("Planning stays in Home.", { exact: true })
        .waitFor({ timeout: 15000 });
      await button("Projects").click();
      await expect(rows).toHaveCount(0);
      await button("Back to chats").click();
      const homeId = await locationId();
      await submit(request);
      await button("Decline").waitFor({ timeout: 15000 });
      const approval = screen.getByRole("group", "Start project thread");
      await expect(approval).toContainText("Needs approval");
      await expect(approval).toContainText("Scout");
      await expect(approval).toContainText("Shop");
      await expect(approval).toContainText("devReplay");
      await expect(approval).toContainText("multi-turn");
      await expect(approval.getByRole("button", "Start thread")).toBeEnabled();
      await app.screenshot("approval");
      await browser.setViewport({ width: 390, height: 844 });
      const decline = approval.getByRole("button", "Decline");
      await decline.scrollIntoView();
      await app.screenshot("approval-phone");
      await decline.click();
      await browser.setViewport({ width: 1370, height: 860 });
      await screen.getByText("Review declined.", { exact: true }).waitFor({ timeout: 10000 });
      await button("Projects").click();
      await expect(rows).toHaveCount(0);
      await button("Back to chats").click();
      await expect(button("Open in Code")).toHaveCount(0);
      await submit(request);
      await button("Start thread").waitFor({ timeout: 15000 });
      await composer.fill("Private Home note");
      await button("Start thread").click();
      const link = button("Open in Code");
      await link.waitFor({ timeout: 25000 });
      await expect(link).toHaveCount(1);
      expect(await locationId()).toBe(homeId);
      await expect(composer).toContainText("Private Home note");
      await app.screenshot("handoff");
      await link.click();
      const back = button("Back to Scout");
      await back.waitFor();
      const target = await locationId();
      expect(target).not.toBe(homeId);
      await expect(browser.locator("[data-thread-pane]")).toHaveCount(1);
      await composer.fill("Worker notes");
      await screen
        .getByText(/first fixture turn complete/)
        .first()
        .waitFor();
      const { thread, runs } = await runPromise(
        Effect.flatMap(rpcClient(T3_HOME, url), (client) =>
          client[orchestration.getThreadProjection]({ threadId: ThreadId.make(target) }),
        ).pipe(Effect.scoped),
      );
      expect(thread.projectId).toBe(state.projectId);
      expect(thread.bot ?? null).toBeNull();
      expect(thread.worktreePath).toBeTruthy();
      expect(runs).toHaveLength(1);
      await app.screenshot("worker");
      await back.click();
      await expect(composer).toContainText("Private Home note");
      expect(await locationId()).toBe(homeId);
      await expect(link).toHaveCount(1);
      await link.click();
      await expect(composer).toContainText("Worker notes");
      expect(await locationId()).toBe(target);
      await back.click();
      await expect(link).toHaveCount(1);
      await button("Projects").click();
      await expect(rows).toHaveCount(1);
      await button("Back to chats").click();
      await app.screenshot("returned");
    } finally {
      await runPromise(state.restore);
    }
  },
);
