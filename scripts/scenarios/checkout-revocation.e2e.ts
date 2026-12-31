import { expect } from "e2e";
import { CommandId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import { T3_HOME } from "../e2e.config.ts";
import { checkoutFixture } from "./checkoutFixture.ts";
import { runPromise, test, WEB, rpcClient } from "./t3.ts";

test(
  "Another client can revoke an offer or a result and a stopped job needs new approval",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const data = await runPromise(checkoutFixture);
    await t3.project("Shop", { "checkout.html": data.html }, { omitReadme: true });
    await browser.setViewport({ width: 1350, height: 900 });
    await t3.open("/");
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const card = screen.getByRole("article", "Guest checkout result");
    const use = <A, E>(
      call: (rpc: Effect.Success<ReturnType<typeof rpcClient>>) => Effect.Effect<A, E>,
    ) =>
      runPromise(Effect.flatMap(rpcClient(T3_HOME, app.baseUrl ?? ""), call).pipe(Effect.scoped));
    const directory = () =>
      use((client) =>
        client[WS_METHODS.botsSubscribe]({}).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
      );
    const setWorkerEnabled = async (enabled: boolean) => {
      const { id, revision } = (await directory()).bots.find((bot) => bot.name === "Trace")!;
      await use((client) =>
        client[WS_METHODS.botsWrite]({ type: "enable", id, revision, enabled }),
      );
    };
    await t3.createBotHome("Guard");
    await use((client) =>
      client[WS_METHODS.botsWrite]({
        type: "create",
        profile: {
          kind: "coding",
          name: "Trace",
          avatar: "Scout",
          enabled: true,
          soul: "Review checkout.",
          modelSelection: null,
          memoryMode: "manual",
          grants: [],
        },
      }),
    );
    await expect(button("Open Guard Home")).toHaveAttribute("aria-current", "page");
    const home = (await directory()).bots.find((bot) => bot.name === "Guard")!;
    const results = () =>
      use((client) =>
        client[WS_METHODS.privateFixFeed]({ kind: "home", id: home.id }).pipe(
          Stream.runHead,
          Effect.map(Option.getOrThrow),
          Effect.map((value) => value.results),
        ),
      );
    const propose = async () => {
      await button("Chat tools").click();
      await screen.getByRole("menuitem", "Checkout demo", { exact: true }).click();
      await screen.getByRole("textbox", "Bug report").fill("Review the unexpected $5 charge");
      await screen.getByRole("combobox", "Target project").click();
      await screen.getByRole("option", "Shop").click();
      await screen.getByRole("combobox", "Coding agent").click();
      await screen.getByRole("option", "Trace").click();
      await screen.getByRole("checkbox", /Did a guest/).click();
      await button("Review request").click();
      await button("Approve once").waitFor();
    };
    await propose();
    const [old] = await results();
    const retry = () =>
      use((client) =>
        client[WS_METHODS.privateFixAction]({
          action: "approve",
          jobId: old!.job.jobId,
          revision: old!.job.revision,
        }).pipe(Effect.flip),
      );
    await setWorkerEnabled(false);
    await expect(card).toHaveCount(0);
    await retry();
    await setWorkerEnabled(true);
    await button("New chat with Trace").waitFor();
    await retry();
    expect(await runPromise(data.current)).toHaveLength(0);
    await propose();
    await button("Approve once").click();
    await button("Open in Code").waitFor({ timeout: 20000 });
    await button("Stop").click();
    await card.getByText("Stopped", { exact: true }).waitFor({ timeout: 8000 });
    await app.screenshot("stopped");
    await expect(button("Recheck")).toHaveCount(0);
    await button("Dismiss").click();
    await expect(card).toHaveCount(0);
    await propose();
    await expect(card).toHaveCount(1);
    expect(await runPromise(data.current)).toHaveLength(1);
    await button("Approve once").click();
    await card.getByText("3 checks passed").waitFor({ timeout: 40000 });
    await app.screenshot("confirmed-again");
    const [current] = await results();
    const archived = (value: boolean) =>
      use((client) =>
        client[WS_METHODS.projectsMutate]({
          type: "project.update",
          commandId: CommandId.make(value ? "archive-test" : "restore-test"),
          projectId: current!.job.projectId,
          archived: value,
        }),
      );
    await archived(true);
    await expect(card).toHaveCount(0);
    expect(await results()).toHaveLength(0);
    await archived(false);
    await card.getByText("3 checks passed").waitFor();
    await button("Try checkout").click();
    await screen.getByRole("img", "Now · this worktree").waitFor({ timeout: 20000 });
    await setWorkerEnabled(false);
    await expect(card).toHaveCount(0);
    await expect(screen.getByRole("img", "Now · this worktree")).toHaveCount(0);
    expect(await results()).toHaveLength(0);
    await use((client) =>
      client[WS_METHODS.privateFixTry]({
        jobId: current!.job.jobId,
        revision: current!.job.revision,
        afterId: current!.job.afterId!,
        subtotalCents: 5000,
      }).pipe(Effect.flip),
    );
    expect(await runPromise(data.current)).toHaveLength(2);
    await app.screenshot("revoked");
  },
);
