import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { authorize, revoke } from "../src/t3/auth.ts";
import { openT3 } from "../src/t3/client.ts";
import { SignInRequired } from "../src/problem.ts";
import { withStock } from "./stock.ts";

NodeTest.test("supervised bot connector launches, recovers, and exchanges follow-ups with T3", () =>
  withStock(async (stock) => {
    let grant: Awaited<ReturnType<typeof authorize>> | undefined;
    let client: Awaited<ReturnType<typeof openT3>> | undefined;
    let revoked = false;
    try {
      grant = await authorize(
        stock.endpoint,
        (url) => stock.approve(url),
        new AbortController().signal,
      );
      client = await openT3(grant);
      const catalog = await client.catalog();
      const project = catalog.projects.find((candidate) => candidate.title === "Cue");
      NodeAssert.ok(project, "the stock Cue project is present");
      NodeAssert.ok(
        catalog.providers
          .find((provider) => provider.providerInstanceId === "devReplay")
          ?.models.some((model) => model.id === "multi-turn"),
        "Replay exposes its multi-turn model",
      );

      const clientRequestId = "stock-launch-recovery";
      const launched = await client.launch(
        {
          projectId: project.id,
          title: "Connector stock run",
          message: "Complete this test run.",
          workspace: "worktree",
          model: { instanceId: "devReplay", model: "multi-turn" },
        },
        clientRequestId,
      );
      const recovered = await client.recover(project.id, clientRequestId);
      NodeAssert.equal(recovered?.threadId, launched.threadId);
      const target = { threadId: launched.threadId, projectId: project.id };
      const runId = launched.runId ?? (await client.read(target)).thread.activeRunId;
      NodeAssert.ok(runId, "the launched thread has a run to wait for");
      const completed = await client.wait(target, runId, 30_000);
      NodeAssert.equal(completed.timedOut, false);
      NodeAssert.equal(completed.status, "completed");

      const cliMessage = "Stock CLI follow-up marker";
      await stock.cli("thread", "send", launched.threadId, cliMessage, "--wait");
      NodeAssert.ok(
        (await client.read(target)).items.some((item) => item.text?.includes(cliMessage)),
      );

      const clientMessage = "Stock client follow-up marker";
      const sent = await client.send(target, clientMessage, "stock-client-follow-up");
      const followUp = await client.wait(target, sent.runId, 30_000);
      NodeAssert.equal(followUp.timedOut, false);
      NodeAssert.equal(followUp.status, "completed");
      const shown = JSON.parse(await stock.cli("thread", "show", launched.threadId, "--json")) as {
        thread: { threadId: string };
        messages: { text: string }[];
      };
      NodeAssert.equal(shown.thread.threadId, launched.threadId);
      NodeAssert.ok(shown.messages.some((message) => message.text.includes(clientMessage)));

      await client.close();
      client = undefined;
      await revoke(grant);
      revoked = true;
      await NodeAssert.rejects(openT3(grant), SignInRequired);
    } finally {
      await client?.close();
      if (grant && !revoked) await revoke(grant).catch(() => {});
    }
  }),
);

NodeTest.test("read-only bot access cannot launch a thread", () =>
  withStock(async (stock) => {
    const grant = await authorize(
      stock.endpoint,
      (url) => stock.approve(url, "read-only"),
      new AbortController().signal,
    );
    const client = await openT3(grant);
    try {
      const project = (await client.catalog()).projects.find(
        (candidate) => candidate.title === "Cue",
      );
      NodeAssert.ok(project);
      await NodeAssert.rejects(
        client.launch(
          {
            projectId: project.id,
            title: "Read-only launch must fail",
            message: "This should be rejected.",
            workspace: "worktree",
            model: { instanceId: "devReplay", model: "multi-turn" },
          },
          "stock-read-only-launch",
        ),
        /read-only/i,
      );
    } finally {
      await client.close();
      await revoke(grant);
    }
  }),
);
