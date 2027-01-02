import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { Library } from "../src/library.ts";
import { Messenger } from "../src/messenger.ts";

function setup(
  t: NodeTest.TestContext,
  respond?: (body: string) => Promise<Response>,
  subscription: ConstructorParameters<typeof Messenger>[1]["subscription"] = async () => {
    throw new Error("Unexpected subscription request");
  },
) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bot-chats-"));
  const library = new Library(NodePath.join(root, "chats.json"));
  const service = new Messenger(library, {
    subscription,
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

const subscription = { engine: "codex", model: "luna", shareNotes: false } as const;
NodeTest.test(
  "subscription requests stay within the current service, conversation and bot",
  async (t) => {
    const prompts: string[] = [];
    const { library, service } = setup(t, undefined, async (choice, body) => {
      prompts.push(body);
      return "Reply from " + choice.engine;
    });
    const bot = library.bot("loopy");
    library.message(bot.id, "user", "LOCAL", { brief: { name: "secret.md", text: "SECRET" } });
    library.message("bolt", "user", "BOLT", { engine: "codex" });
    library.message(bot.id, "user", "OTHER CHANNEL", { engine: "claude" });
    library.saveBot({ ...bot, subscription });
    await service.run({ ...chat, subscription, text: "Remember that I prefer Fridays." });
    await service.run({
      ...chat,
      subscription,
      text: "Make a plan",
      brief: { name: "notes.txt", text: "Waterfront" },
    });
    await service.run({ ...chat, subscription, text: "Shorten it." });
    NodeAssert.equal(prompts.length, 2);
    NodeAssert.match(prompts[1]!, /Waterfront.*Reply from codex.*Shorten/);
    NodeAssert.doesNotMatch(prompts.join(" "), /LOCAL|SECRET|OTHER CHANNEL|BOLT|Fridays/);
    const shared = { ...subscription, shareNotes: true };
    library.saveBot({ ...library.bot(bot.id), subscription: shared });
    const chatId = library.newChat(bot.id).id;
    await service.run({ ...chat, chatId, subscription: shared, text: "Which day?" });
    NodeAssert.match(prompts[2]!, /Fridays/);
    NodeAssert.doesNotMatch(prompts[2]!, /Waterfront/);
    NodeAssert.deepEqual(library.data.links, []);
  },
);

NodeTest.test(
  "a changed destination cannot receive a stale draft and a failed subscription never falls back",
  async (t) => {
    const { library, service } = setup(t, undefined, async () => {
      throw new Error("Plan unavailable");
    });
    library.saveBot({ ...library.bot("loopy"), subscription });
    await NodeAssert.rejects(service.run({ ...chat, text: "Private" }), /destination/);
    NodeAssert.equal(library.data.messages.length, 0);
    const send = { ...chat, subscription, text: "Try Friday" };
    await NodeAssert.rejects(service.run(send), /Plan unavailable/);
    await NodeAssert.rejects(service.run(send), /Plan unavailable/);
    NodeAssert.deepEqual(
      library.data.messages.map((m) => m.role),
      ["user"],
    );
  },
);

NodeTest.test("subscription T3 drafts use one message and only create a proposal", async (t) => {
  const { library, service } = setup(t, undefined, async (_, body) => {
    NodeAssert.match(body, /Check export/);
    NodeAssert.doesNotMatch(body, /PRIVATE/);
    return JSON.stringify({ title: "Export", message: "Check export in a test." });
  });
  library.message("loopy", "user", "PRIVATE", { engine: "codex" });
  library.saveBot({ ...library.bot("loopy"), subscription, notes: "PRIVATE" });
  await service.run({ ...chat, subscription, intent: "draft", text: "Check export" });
  NodeAssert.equal(library.data.messages.at(-1)?.proposal?.title, "Export");
  NodeAssert.equal(library.data.pending.length, 0);
});

NodeTest.test(
  "an abandoned subscription request and its file never ride along on a later turn",
  async (t) => {
    const requests: string[] = [];
    const { service, library } = setup(t, undefined, async (_, body) => {
      requests.push(body);
      if (requests.length === 1) throw new Error("Signed out");
      return "Done";
    });
    library.saveBot({ ...library.bot("loopy"), subscription });
    await NodeAssert.rejects(
      service.run({
        ...chat,
        subscription,
        text: "Abandoned",
        brief: { name: "private.txt", text: "SECRET" },
      }),
      /Signed out/,
    );
    await service.run({ ...chat, subscription, text: "New question" });
    await service.run({ ...chat, subscription, text: "Follow-up" });
    NodeAssert.doesNotMatch(requests.slice(1).join(" "), /SECRET|Abandoned/);
    NodeAssert.match(requests[2]!, /New question.*Done.*Follow-up/);
  },
);
