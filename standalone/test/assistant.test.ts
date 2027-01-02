import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { chat, context, models } from "../src/assistant.ts";
import type { Bot } from "../src/domain.ts";
const bot: Bot = {
  id: "bolt",
  name: "Bolt",
  model: "local",
  instructions: "Help with code",
  notes: "Always test it",
  avatar: "Bolt",
};
const history = [
  { id: "1", botId: "loopy", role: "user" as const, text: "keep private", createdAt: 0 },
  { id: "2", botId: "bolt", role: "user" as const, text: "add a test", createdAt: 1 },
];
NodeTest.test("only the selected bot's notes and private messages can reach a model", () => {
  const messages = context(bot, history);
  NodeAssert.equal(messages.length, 2);
  NodeAssert.match(messages[0]!.content, /Always test it/);
  NodeAssert.equal(messages[1]?.content, "add a test");
  NodeAssert.doesNotMatch(JSON.stringify(messages), /keep private/);
});

NodeTest.test(
  "a local attachment question stays a chat, while requests and revisions can deliver files",
  () => {
    const brief = { name: "Demo notes.md", text: "Make a file for the demo in Room 207." };
    const instructions = (text: string) =>
      context(bot, [{ ...history[1]!, text, brief }])[0]!.content;
    for (const question of ["What room is the demo in?", "What does the file say about the demo?"])
      NodeAssert.doesNotMatch(instructions(question), /~~~file/);
    for (const task of [
      "Make me a Markdown file",
      "Turn my notes into a file",
      "Revise demo.md and use short bullets",
    ])
      NodeAssert.match(instructions(task), /~~~file/);
  },
);

NodeTest.test("cloud models cannot be selected as a local assistant", async () => {
  const list = await models(async () =>
    Response.json({
      models: [
        { name: "local", size: 5_000_000 },
        { name: "other", remote_model: "cloud", size: 150 },
        { name: "large:cloud", size: 1 },
        { name: "remote", remote_host: "https://example.com" },
      ],
    }),
  );
  NodeAssert.deepEqual(list, ["local"]);
});

NodeTest.test(
  "an explicit draft is an editable proposal and cannot select a destination",
  async () => {
    const seen: string[] = [];
    const response = await chat(
      bot,
      history,
      new AbortController().signal,
      () => {},
      async (input) => {
        const url = new URL(input.toString());
        NodeAssert.equal(url.origin, "http://127.0.0.1:11434");
        seen.push(url.pathname);
        if (url.pathname === "/api/tags")
          return Response.json({ models: [{ name: "local", size: 3_000_000 }] });
        if (url.pathname === "/api/show") return Response.json({ capabilities: ["tools"] });
        const content = JSON.stringify({
          title: "Test export",
          message: "Check subtitles",
          projectId: "unselected",
        });
        return new Response(JSON.stringify({ message: { content }, done: true }));
      },
      "draft",
    );
    NodeAssert.deepEqual(response.proposal, { title: "Test export", message: "Check subtitles" });
    NodeAssert.deepEqual(seen, ["/api/tags", "/api/show", "/api/chat"]);
  },
);

NodeTest.test("an incomplete stream never becomes a successful assistant reply", async () => {
  await NodeAssert.rejects(
    chat(
      bot,
      history,
      new AbortController().signal,
      () => {},
      async (input) => {
        if (String(input).endsWith("/tags")) return Response.json({ models: [{ name: "local" }] });
        if (String(input).endsWith("/show")) return Response.json({});
        return new Response('{"message":{"content":"half"},"done":false}\n');
      },
    ),
    /stopped/,
  );
});

NodeTest.test(
  "a private request cannot trigger a coding proposal even if the model suggests one",
  async () => {
    const response = await chat(
      bot,
      history,
      new AbortController().signal,
      () => {},
      async (input, init) => {
        if (String(input).endsWith("/tags")) return Response.json({ models: [{ name: "local" }] });
        if (String(input).endsWith("/show")) return Response.json({ capabilities: ["tools"] });
        const body = JSON.parse(String(init?.body));
        NodeAssert.equal(body.tools, undefined);
        NodeAssert.equal(body.format, undefined);
        return new Response(
          JSON.stringify({
            message: {
              content: "Milk and Honey",
              tool_calls: [
                {
                  function: {
                    name: "prepare_task",
                    arguments: { title: "Cafe", message: "Come up with a name" },
                  },
                },
              ],
            },
            done: true,
          }),
        );
      },
    );
    NodeAssert.equal(response.proposal, undefined);
    NodeAssert.equal(response.text, "Milk and Honey");
  },
);

NodeTest.test(
  "a coding draft uses only the latest request and no bot profile or earlier messages",
  () => {
    const messages = context(
      bot,
      [...history, { ...history[1]!, text: "Reproduce the export bug." }],
      "draft",
    );
    NodeAssert.equal(messages.length, 2);
    NodeAssert.equal(messages[1]?.content, "Reproduce the export bug.");
    NodeAssert.doesNotMatch(
      JSON.stringify(messages),
      /Help with code|Always test it|keep private|add a test|Bolt/,
    );
  },
);

NodeTest.test("a changed local model cannot send private notes to a cloud runtime", async () => {
  const calls: string[] = [];
  await NodeAssert.rejects(
    chat(
      bot,
      history,
      new AbortController().signal,
      () => {},
      async (input) => {
        calls.push(new URL(input.toString()).pathname);
        if (String(input).endsWith("/tags")) return Response.json({ models: [{ name: "local" }] });
        return Response.json({ remote_host: "https://example.com" });
      },
    ),
    /local Ollama/,
  );
  NodeAssert.deepEqual(calls, ["/api/tags", "/api/show"]);
});

NodeTest.test("an unverifiable local model never receives the conversation", async () => {
  let submitted = false;
  await NodeAssert.rejects(
    chat(
      bot,
      history,
      new AbortController().signal,
      () => {},
      async (input) => {
        if (String(input).endsWith("/tags")) return Response.json({ models: [{ name: "local" }] });
        if (String(input).endsWith("/show"))
          return Response.json({ error: "missing" }, { status: 404 });
        submitted = true;
        return new Response("");
      },
    ),
  );
  NodeAssert.equal(submitted, false);
});
