import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { context, finish } from "../src/assistant.ts";
import { inScratch } from "../src/accounts.ts";
import { fileReply, isFileMessage, streamingText, versions } from "../src/documents.ts";
import { Library } from "../src/library.ts";

const contents = "# Friday\n\n- Walk by the harbour.";
const delivery = (name: string, body = contents) =>
  "Here's your plan.\n\n~~~file " + name + "\n" + body + "\n~~~";

NodeTest.test("only complete, safe single text files get a file card", () => {
  const text = delivery("Day one.md");
  NodeAssert.equal(streamingText(text), "Here's your plan.");
  NodeAssert.deepEqual(finish(text, "chat"), {
    text: "Here's your plan.",
    document: { name: "Day one.md", text: contents },
  });
  for (const invalid of [
    "../escape.md",
    "/tmp/notes.txt",
    "...md",
    "hidden.command",
    "left\\path.md",
    "notes.md\u202e.txt",
    "notes:copy.md",
    "a".repeat(100) + ".md",
  ]) {
    NodeAssert.deepEqual(fileReply(delivery(invalid)), { text: delivery(invalid) });
  }
  for (const malformed of [
    text.slice(0, -3),
    text + "\n" + text,
    delivery("Plan.txt", ""),
    delivery("Plan.md", "x".repeat(12001)),
  ])
    NodeAssert.deepEqual(fileReply(malformed), { text: malformed });
});

NodeTest.test(
  "file history survives restart and is scoped to the bot, chat and provider",
  async () => {
    await inScratch(async (root) => {
      const db = root + "/chat.json";
      const library = new Library(db);
      const { document } = fileReply(delivery("Plan.md"));
      const chatId = library.newChat("loopy").id;
      library.message("loopy", "assistant", "Another thread", { document, chatId });
      library.message("loopy", "assistant", "Another engine", { document, engine: "claude" });
      library.message("bolt", "assistant", "Different bot", { document });
      library.message("loopy", "assistant", "Original", { document });
      library.message("loopy", "assistant", "Revised", {
        document: { name: "Plan.md", text: "- Lunch at noon." },
      });
      const restored = new Library(db);
      const file = restored.data.messages.at(-1)!;
      NodeAssert.ok(isFileMessage(file));
      const history = versions(restored.data.messages, file);
      NodeAssert.deepEqual(
        history.map((m) => m.text),
        ["Original", "Revised"],
      );
      NodeAssert.match(context(restored.bot("loopy"), history).at(-1)!.content, /Lunch at noon/);
      NodeAssert.equal(restored.document(history[0]!.id).text, contents);
      restored.choose("bolt", null);
      NodeAssert.throws(() => restored.document(file.id), /no longer/);
      restored.choose("loopy", null);
      restored.clear("loopy");
      NodeAssert.throws(() => restored.document(file.id), /no longer/);
    });
  },
);
