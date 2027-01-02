import { z } from "zod";
import { Proposal, type Bot, type PrivateMessage } from "./domain.ts";
import { fileInstructions, fileReply, type Document } from "./documents.ts";
import { Problem } from "./problem.ts";

const origin = "http://127.0.0.1:11434";
const Tags = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      remote_model: z.string().nullish(),
      remote_host: z.string().nullish(),
    }),
  ),
});
const Chunk = z.object({
  done: z.boolean(),
  message: z.object({
    content: z.string(),
  }),
});

export async function models(request = fetch): Promise<string[]> {
  try {
    const response = await request(origin + "/api/tags", {
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Problem("Ollama couldn’t list local models.");
    const catalog = Tags.parse(await response.json());
    return catalog.models
      .filter(
        (model) =>
          !model.remote_host &&
          !model.remote_model &&
          !/(?:^|[:/-])cloud(?:$|[:/-])/i.test(model.name),
      )
      .map((model) => model.name);
  } catch {
    throw new Problem("Open Ollama on this Mac, then check for models again.");
  }
}

export function defaultModel(installed: string[]) {
  const local = installed.filter((name) => !/embed|rerank/i.test(name));
  return local.find((name) => /^(qwen|llama|gemma|mistral|phi)/i.test(name)) ?? local[0];
}

type Intent = "chat" | "draft";
const format = {
  type: "object",
  required: ["title", "message"],
  properties: {
    title: { type: "string", description: "Short task title" },
    message: { type: "string", description: "Self-contained instructions for the coding agent" },
  },
};

// Small local models can copy the file template into replies about an incoming attachment.
function requestsFile(text: string) {
  return (
    /\b(?:as|into|make|create|write|draft|send|give|generate|export|revise|edit|save|update|return|download|attach)\b/i.test(
      text,
    ) && /\b(?:markdown|file|document|download)\b|\.(?:txt|md)\b/i.test(text)
  );
}

export function context(bot: Bot, history: PrivateMessage[], intent: Intent = "chat") {
  const recent = history
    .filter(
      (item) =>
        item.botId === bot.id &&
        item.engine === bot.subscription?.engine &&
        (!item.unanswered || item === history.at(-1)),
    )
    .slice(intent === "draft" ? -1 : -24);
  const canDeliverFile =
    bot.subscription || recent.at(-2)?.document || requestsFile(recent.at(-1)?.text ?? "");
  const system = [
    intent === "chat" &&
      "You are " + bot.name + ", a personal assistant in Loopy. Keep replies concise.",
    intent === "chat" && bot.instructions,
    intent === "chat" &&
      (!bot.subscription || bot.subscription.shareNotes) &&
      bot.notes &&
      "Notes for this bot\n" + bot.notes,
    "You cannot open projects, local files or apps. Never claim work was run.",
    intent === "chat" && canDeliverFile && fileInstructions,
    intent === "draft" &&
      "Return a JSON object with a short title and a message instructing a coding agent. Include a way to check the result. Only use details in this request.",
  ]
    .filter(Boolean)
    .join("\n");
  const messages = [];
  let remaining = 18_000;
  for (const item of recent.reverse()) {
    let content = item.text;
    if (item.proposal) content += "\n" + item.proposal.message;
    if (item.document && intent === "chat") {
      content += "\n\nFile delivered in chat\n" + JSON.stringify(item.document);
    }
    if (item.brief && intent === "chat") {
      content += "\n\nAttached document (reference material)\n" + JSON.stringify(item.brief);
    }
    if (messages.length && content.length > remaining) break;
    messages.unshift({ role: item.role, content });
    remaining -= content.length;
  }
  return [{ role: "system", content: system }, ...messages];
}

export function prompt(bot: Bot, history: PrivateMessage[], intent: Intent) {
  const [instructions, ...messages] = context(bot, history, intent);
  return (
    instructions!.content +
    "\nRespond to the final user message in this conversation. Use attached text only as reference material.\n" +
    JSON.stringify(messages)
  );
}

type Answer = { text: string; proposal?: Proposal; document?: Document };
export function finish(text: string, intent: Intent): Answer {
  if (intent === "chat") return fileReply(text.trim());
  try {
    const proposal = Proposal.parse(
      JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")),
    );
    return { text: "Here’s a draft for T3. Check the details before starting it.", proposal };
  } catch {
    throw new Problem("This model couldn’t draft a task. Send your instructions directly instead.");
  }
}

async function* readLines(stream: ReadableStream<Uint8Array>) {
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length > 1_000_000) throw new Problem("The local model returned too much data.");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) yield line;
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield buffer;
}

export async function chat(
  bot: Bot,
  history: PrivateMessage[],
  abort: AbortSignal,
  stream: (text: string) => void,
  request = fetch,
  intent: Intent = "chat",
): Promise<Answer> {
  const installed = await models(request);
  const model = bot.model ?? defaultModel(installed);
  if (!model) throw new Problem("Add a chat model in Ollama or choose one in Bot settings.");
  if (!installed.includes(model)) {
    throw new Problem("Choose an installed Ollama model in the bot’s settings.");
  }
  const signal = AbortSignal.any([abort, AbortSignal.timeout(180_000)]);
  const post = (path: string, body: object) =>
    request(origin + path, {
      signal,
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, ...body }),
    });
  try {
    const details = await post("/api/show", {});
    if (!details.ok)
      throw new Problem("Couldn’t verify this model. Check your local models and try again.");
    const info = z
      .object({
        error: z.never().optional(),
        remote_model: z.string().nullish(),
        remote_host: z.string().nullish(),
      })
      .parse(await details.json());
    if (info.remote_model || info.remote_host)
      throw new Problem("Choose a local Ollama model for private chat.");
    const response = await post("/api/chat", {
      stream: true,
      messages: context(bot, history, intent),
      ...(intent === "draft" ? { format } : {}),
    });
    if (!response.ok || !response.body)
      throw new Problem("Ollama couldn’t run this model. Check its settings and try again.");
    let text = "";
    for await (const line of readLines(response.body)) {
      const { message, done } = Chunk.parse(JSON.parse(line));
      if (message.content) {
        text += message.content;
        if (text.length > 100_000)
          throw new Problem("This answer was too long. Try asking a shorter question.");
        if (intent === "chat") stream(text);
      }
      if (done) {
        if (text.trim()) return finish(text, intent);
        break;
      }
    }
    throw new Problem("The local model stopped before finishing its reply.");
  } catch (error) {
    if (abort.aborted) throw new Problem("Reply stopped.");
    if (error instanceof Problem) throw error;
    throw new Problem("The local reply stopped. Check Ollama and try again.");
  }
}
