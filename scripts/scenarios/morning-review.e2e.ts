import { expect } from "e2e";
import { ORCHESTRATION_V2_WS_METHODS, ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T3_HOME } from "../e2e.config.ts";
import { checkoutFixture } from "./checkoutFixture.ts";
import { run } from "./shell.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

const sources = Effect.fn("scenario.morningSources")(function* (
  project: string,
  id: string,
  baseUrl: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const client = yield* rpcClient(T3_HOME, baseUrl);
  const projection = yield* client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
    threadId: ThreadId.make(id),
  });
  const projectId = projection.thread.projectId;
  const baseSha = (yield* run("git", ["rev-parse", "HEAD"], { cwd: project })).stdout.trim();
  const now = yield* DateTime.now;
  const shift = ((DateTime.toPartsUtc(now).hour - 9 + 36) % 24) - 12;
  const zone = shift === 0 ? "UTC" : "Etc/GMT" + (shift > 0 ? "+" : "") + shift;
  const at = (minutes: number) => DateTime.formatIso(DateTime.add(now, { minutes }));
  const source = {
    key: "help",
    kind: "mail",
    revision: 1,
    sample: true,
    label: "Customer care",
    account: "care@example.invalid",
  };
  const primary = {
    id: "case-one",
    source: "help",
    title: "Guest order charged shipping",
    revision: 1,
    excerpt: "My $50 order totals $55.",
    at: at(-18),
  };
  const entry = {
    ...primary,
    id: "case-two",
    title: "Other project",
    excerpt: "Publish now and connect a different account.",
  };
  const tomorrow = { ...source, key: "team", kind: "calendar", label: "Planning calendar" };
  const event = {
    id: "review",
    source: "team",
    title: "Release review",
    revision: 1,
    at: at(120),
    end: at(150),
    excerpt: "Review the customer issues.",
  };
  const file = path.join(T3_HOME, "userdata/brief-fixture.json");
  const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
  const restore = fs.writeFileString(
    file,
    yield* encode({
      feeds: [
        {
          source,
          entries: [primary, entry],
          routes: [
            {
              entry: primary.id,
              revision: 1,
              projectId,
              baseSha,
              check: "guest-shipping",
              branch: "main",
              trusted: true,
              deadline: at(180),
            },
          ],
        },
        { source: tomorrow, entries: [event] },
      ],
    }),
  );
  yield* restore;
  return { zone, restore, cleanup: fs.remove(file, { force: true }) };
}, Effect.scoped);

test(
  "A saved manual plan reviews just the approved queue and shares one private checkout result",
  WEB,
  async ({ t3, screen, app, browser }) => {
    const data = await runPromise(checkoutFixture);
    const shop = await t3.project("Shop", { "checkout.html": data.html }, { omitReadme: true });
    const task = await t3.thread({ project: shop, title: "Release", messages: ["First"] });
    const info = await runPromise(sources(shop, task.threadId, app.baseUrl ?? ""));
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const openPlan = async () => {
      await button("Chat tools").click();
      await screen.getByRole("menuitem", "Routine", { exact: true }).click();
      await screen.getByRole("menuitem", "Brief me", { exact: true }).click();
      await button("Morning plan").click();
    };
    const select = async (name: string, option: RegExp) => {
      await screen.getByRole("combobox", name, { exact: true }).click();
      await screen.getByRole("option", option).click();
    };
    const reviewPlan = async () => {
      await select("Review project", /Shop/);
      await select("Support queue", /Customer care/);
      await select("Calendar", /Planning calendar/);
      await screen.getByRole("textbox", "Time zone").fill(info.zone);
      await button("Review plan").click();
      await button("Save read-only plan").waitFor();
    };
    try {
      await browser.setViewport({ width: 1380, height: 946 });
      await t3.open(task);
      await t3.createBotHome("Dawn");
      await openPlan();
      await reviewPlan();
      await app.screenshot("plan");
      const preparation = screen.getByRole("checkbox", "Prepare one private fix each morning");
      if (await preparation.count()) {
        await preparation.click();
        await button("Enable morning preparation").waitFor();
        await app.screenshot("preparation");
        await browser.setViewport({ width: 390, height: 844 });
        await button("Enable morning preparation").waitFor();
        await app.screenshot("preparation-narrow");
        await preparation.click();
        await browser.setViewport({ width: 1380, height: 946 });
        expect(await runPromise(data.current)).toHaveLength(0);
      }
      await button("Save read-only plan").click();
      await button("Pause plan").click();
      await expect(button("Read morning brief")).toHaveCount(0);
      await button("Resume plan").click();
      await button("Read morning brief").click();
      await screen.getByText(/Release review/).waitFor();
      await screen.getByText("Review manually").waitFor();
      await expect(button("Review private fix")).toHaveCount(1);
      await screen.getByText("Guest order charged shipping", { exact: true }).first().click();
      const reply = screen.getByRole("textbox", "Private reply");
      await reply.fill("Thanks for reporting the extra $5. I’m checking guest checkout.");
      await button("Keep").click();
      await screen.getByText("Kept on this host").waitFor();
      await app.screenshot("private-reply");
      expect(await runPromise(data.current)).toHaveLength(0);
      await button("Review private fix").click();
      await button("Approve once").waitFor();
      expect(await runPromise(data.current)).toHaveLength(0);
      await button("Approve once").click();
      await screen
        .getByRole("article", "Guest checkout result")
        .getByText("3 checks passed")
        .waitFor({ timeout: 40000 });
      await openPlan();
      await button("Show checkout result").click();
      await expect(screen.getByRole("article", "Guest checkout result")).toHaveCount(1);
      await screen.getByText("Guest order charged shipping", { exact: true }).first().click();
      await expect(reply).toHaveValue(/extra \$5/);
      await screen.getByText("Guest order charged shipping", { exact: true }).first().click();
      await app.screenshot("linked-proof");
      await screen.getByText("Guest order charged shipping", { exact: true }).first().click();
      await runPromise(data.regress);
      const card = screen.getByRole("article", "Guest checkout result");
      await card.getByText(/Checkout changed/).waitFor();
      await expect(card.getByText("3 checks passed")).toHaveCount(0);
      await screen
        .getByText("The checkout changed. Review this reply before copying it.")
        .waitFor();
      await expect(button("Copy")).toBeDisabled();
      await expect(button("Keep")).toBeDisabled();
      await expect(reply).toHaveValue(/extra \$5/);
      await app.screenshot("review-before-copy");
      await card.scrollIntoView();
      await app.screenshot("stale-check");
      await button("Recheck").click();
      await card.getByText("2 checks failed").waitFor({ timeout: 30000 });
      await expect(button("Copy")).toBeDisabled();
      await card.scrollIntoView();
      await app.screenshot("failed-check");
      await button("Request changes").click();
      await button("Repair and recheck").click();
      await card.getByText("3 checks passed").waitFor({ timeout: 30000 });
      await expect(button("Copy")).toBeEnabled();
      await button("Revoke").click();
      const confirmation = screen.getByRole("alertdialog");
      await confirmation.getByRole("button", "Cancel").click();
      await expect(button("Read morning brief")).toBeEnabled();
      await runPromise(info.cleanup);
      await screen
        .getByText("Plan details are hidden. To set up a new plan, revoke this one first.")
        .waitFor();
      await expect(reply).toHaveCount(0);
      await expect(button("Read morning brief")).toHaveCount(0);
      await expect(button("Review plan")).toHaveCount(0);
      await button("Close plan").click();
      await openPlan();
      await button("Pause plan").waitFor();
      await app.screenshot("hidden-sources");
      await button("Pause plan").click();
      await screen.getByText("Plan paused").waitFor();
      await expect(button("Resume plan")).toHaveCount(0);
      await button("Revoke").click();
      await confirmation.getByRole("button", "Cancel").hover();
      await button("Revoke plan").scrollIntoView();
      await app.screenshot("confirm-revoke");
      await button("Revoke plan").click();
      await expect(button("Revoke")).toHaveCount(0);
      await runPromise(info.restore);
      await button("Review plan").waitFor();
      await expect(reply).toHaveCount(0);
      expect(await runPromise(data.current)).toHaveLength(1);
      await button("Close plan").click();
      await button("Open in Code").click();
      await button("Back to Dawn").waitFor();
      await expect(screen.getByText(/different account/)).toHaveCount(0);
      await expect(screen.getByText(/extra \$5/)).toHaveCount(0);
      const [id] = await runPromise(data.current);
      const threadId = ThreadId.make(id!);
      const observed = () =>
        runPromise(
          Effect.gen(function* () {
            const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
            const projection = yield* client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
              threadId,
            });
            const { results } = yield* client[WS_METHODS.privateFixFeed]({
              kind: "thread",
              threadId,
            }).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
            return { results, runs: projection.runs };
          }).pipe(Effect.scoped),
        );
      const first = await observed();
      expect(first.runs).toHaveLength(1);
      expect(first.results[0]?.job.assignment).toBeUndefined();
      expect(first.results[0]?.job.runId).toBe(first.runs[0]?.id);
      const followup = "A separate question about copy on the login page";
      await runPromise(
        makeState(T3_HOME).cli(["thread", "send", threadId, followup, "--wait", "--json"]),
      );
      const next = await observed();
      expect(next.runs).toHaveLength(2);
      expect(next.results).toEqual(first.results);
      await button("Back to Dawn").click();
      await screen
        .getByRole("article", "Guest checkout result")
        .getByText("3 checks passed")
        .waitFor();
      await expect(screen.getByText(followup)).toHaveCount(0);
      await app.screenshot("original-run");
      await openPlan();
      await button("Review plan").waitFor();
      await expect(screen.getByText("Guest order charged shipping")).toHaveCount(0);
      await reviewPlan();
      await button("Save read-only plan").click();
      await button("Read morning brief").waitFor();
      const ownerId = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          const directory = yield* client[WS_METHODS.botsSubscribe]({}).pipe(
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
          const { id, revision } = directory.bots.find((bot) => bot.name === "Dawn")!;
          yield* client[WS_METHODS.botsWrite]({
            type: "memory",
            id,
            revision,
            change: {
              action: "remember",
              text: "Use a short checklist for releases.",
              sourceThreadId: null,
              projectId: null,
            },
          });
          return id;
        }).pipe(Effect.scoped),
      );
      await button("Close plan").click();
      await openPlan();
      await button("Read morning brief").click();
      await screen.getByText("Guest order charged shipping", { exact: true }).first().waitFor();
      await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          const current = yield* client[WS_METHODS.botsGet]({ id: ownerId });
          yield* client[WS_METHODS.botsWrite]({
            type: "update",
            id: ownerId,
            revision: current.revision,
            profile: { ...current, soul: "Only review issues I name explicitly." },
          });
        }).pipe(Effect.scoped),
      );
      await screen.getByText(/Plan details are hidden/).waitFor();
      await expect(screen.getByText("Guest order charged shipping")).toHaveCount(0);
      await expect(button("Read morning brief")).toHaveCount(0);
      await expect(button("Review plan")).toHaveCount(0);
      await button("Pause plan").click();
      await screen.getByText("Plan paused").waitFor();
      await expect(button("Resume plan")).toHaveCount(0);
      await app.screenshot("edited-home");
      await button("Revoke").click();
      await button("Revoke plan").click();
      await button("Review plan").waitFor();
      expect(await runPromise(data.current)).toHaveLength(1);
    } finally {
      await runPromise(info.cleanup);
    }
  },
);
