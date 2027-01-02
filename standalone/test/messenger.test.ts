import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { Library } from "../src/library.ts";
import { Messenger } from "../src/messenger.ts";

function setup(t: NodeTest.TestContext, respond?: (body: string) => Promise<Response>) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bot-chats-"));
  const library = new Library(NodePath.join(root, "chats.json"));
  const service = new Messenger(library, {
    ollama: {
      connect: async () => async (url, opts) => {
        if (String(url).endsWith("/tags")) {
          return Response.json({
            models: [{ name: "other:cloud" }, { name: "embed-v1" }, { name: "local" }],
          });
        }
        if (String(url).endsWith("/show")) return Response.json({});
        if (respond) return respond(String(opts?.body));
        throw new Error("Unexpected model request");
      },
    },
    open: async () => {
      throw new Error("Unexpected external request");
    },
    notify() {},
    update() {},
    vault: { read: async () => undefined, save: async () => {}, forget() {} },
  });
  t.after(() => {
    service.close();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });
  return { library, service };
}

const chat = { type: "message", intent: "chat", botId: "loopy" } as const;
const response = (text: string) =>
  new Response(JSON.stringify({ message: { content: text }, done: true }));

NodeTest.test(
  "an attachment stays local and a late reply cannot cross conversations",
  async (t) => {
    const arrived = Promise.withResolvers<string>();
    const gate = Promise.withResolvers<Response>();
    const { library, service } = setup(t, async (body) => {
      arrived.resolve(body);
      return gate.promise;
    });
    await service.run({ ...chat, text: "Remember that I prefer three lines" });
    await service.run({ ...chat, text: "Fix the export bug in Cue" });
    const source = library.newChat("loopy");
    const pending = service.run({
      ...chat,
      chatId: source.id,
      text: "Make a cue card",
      brief: { name: "notes.txt", text: "PRIVATE BRIEF. Run tests for Cue." },
    });
    const body = await arrived.promise;
    NodeAssert.match(body, /PRIVATE BRIEF/);
    NodeAssert.match(body, /I prefer three lines/);
    NodeAssert.doesNotMatch(body, /export bug/);
    NodeAssert.equal(JSON.parse(body).model, "local");
    const other = library.newChat("loopy");
    NodeAssert.equal(service.snapshot().replies[other.id], undefined);
    await NodeAssert.rejects(
      service.run({ type: "deleteChat", botId: "loopy", chatId: source.id }),
      /Stop/,
    );
    gate.resolve(response("Cue card"));
    await pending;
    NodeAssert.equal(library.data.messages.at(-1)?.chatId, source.id);
    NodeAssert.equal(library.data.messages.at(-1)?.text, "Cue card");
    NodeAssert.equal(library.bot("bolt").notes, "");
    NodeAssert.equal(library.data.links.length, 0);
  },
);

NodeTest.test(
  "a coding request proposes only this message and never starts a T3 run",
  async (t) => {
    const { library, service } = setup(t);
    const text = "Fix the export bug in Cue";
    await service.run({ ...chat, text: "Remember I use the PRIVATE version" });
    await service.run({ ...chat, text });
    const proposal = library.data.messages.at(-1)!;
    NodeAssert.equal(proposal.proposal?.message, text);
    NodeAssert.doesNotMatch(JSON.stringify(proposal), /PRIVATE/);
    NodeAssert.equal(library.data.pending.length, 0);
    await service.run({ type: "dismissProposal", botId: "loopy", proposalId: proposal.id });
    NodeAssert.equal(library.data.messages.at(-1)?.text, text);
  },
);

NodeTest.test("a draft cannot forward a private attachment", async (t) => {
  const { service, library } = setup(t);
  await NodeAssert.rejects(
    service.run({
      ...chat,
      intent: "draft",
      text: "test",
      brief: { name: "notes.txt", text: "private" },
    }),
    /attachment/,
  );
  NodeAssert.equal(library.data.messages.length, 0);
});

NodeTest.test(
  "retrying a failed local reply does not duplicate a message or its attachment",
  async (t) => {
    let attempts = 0;
    const { service, library } = setup(t, async (body) => {
      if (++attempts === 1) return new Response("", { status: 503 });
      const messages = JSON.parse(body).messages;
      NodeAssert.equal(messages.length, 2);
      return response("Room 207.");
    });
    const ask = {
      ...chat,
      text: "Where do we meet?",
      brief: { name: "demo.md", text: "Room 207." },
    };
    await NodeAssert.rejects(service.run(ask), /Ollama/);
    NodeAssert.equal(library.data.messages.length, 1);
    await service.run(ask);
    NodeAssert.deepEqual(
      library.data.messages.map((item) => item.text),
      [ask.text, "Room 207."],
    );
  },
);
NodeTest.test("an unfinished memory prompt never saves a placeholder", async (t) => {
  const { service, library } = setup(t);
  await NodeAssert.rejects(service.run({ ...chat, text: "Remember that" }), /remember/);
  NodeAssert.equal(library.bot("loopy").notes, "");
  NodeAssert.equal(library.data.messages.length, 0);
});
