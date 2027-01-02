import { z } from "zod";
import { Brief } from "./brief.ts";
import type { PrivateMessage } from "./domain.ts";
import { inChat } from "./chats.ts";

export const Document = Brief.extend({
  name: z.string().regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _().-]{0,90}\.(?:txt|md)$/iu),
});
export type Document = z.infer<typeof Document>;

export const fileInstructions = [
  "When the user asks for a file, deliver it in this chat. For a revision, return the whole revised file under the same name.",
  "Give a short sentence followed by one file block exactly like this, using a descriptive .md or .txt name and up to 12000 characters:",
  "~~~file example.md",
  "Complete contents go here.",
  "~~~",
  "For ordinary questions reply normally. The user decides whether to save a copy to disk.",
].join("\n");

const marker = /(?:^|\n)~~~file ([^\r\n]{1,100})\r?\n/;

export function streamingText(text: string) {
  const start = text.search(marker);
  return start < 0 ? text : text.slice(0, start).trim() || "Writing a file…";
}

export function fileReply(text: string): { text: string; document?: Document } {
  const start = marker.exec(text);
  if (start && text.endsWith("\n~~~")) {
    const body = text.slice(start.index + start[0].length, -4);
    const file = Document.safeParse({ name: start[1]?.trim(), text: body.trimEnd() });
    if (file.success && !marker.test(body)) {
      return {
        text: text.slice(0, start.index).trim() || "Here’s your file.",
        document: file.data,
      };
    }
  }
  return { text };
}

export type FileMessage = PrivateMessage & { document: Document };
export function isFileMessage(item: PrivateMessage): item is FileMessage {
  return item.role === "assistant" && !!item.document;
}

export function versions(messages: PrivateMessage[], file: FileMessage) {
  const belongs = inChat(file.botId, file.chatId);
  return messages
    .filter(isFileMessage)
    .filter(
      (item) =>
        belongs(item) && item.engine === file.engine && item.document.name === file.document.name,
    );
}
