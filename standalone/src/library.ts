import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import {
  LocalData,
  type Bot,
  type Link,
  type PendingLaunch,
  type PrivateMessage,
} from "./domain.ts";
import { activeChat, inChat } from "./chats.ts";
import { isFileMessage } from "./documents.ts";
import { Problem } from "./problem.ts";
import type { Target, Task } from "./t3/thread.ts";

const initial: LocalData = {
  version: 1,
  chats: [],
  selectedBot: "loopy",
  selectedLink: null,
  theme: "dark",
  notifications: false,
  messages: [],
  pending: [],
  links: [],
  bots: [
    {
      id: "loopy",
      name: "Loopy",
      avatar: "Sunny",
      notes: "",
      model: null,
      instructions: "Help me plan my day, organize my thoughts and decide what needs attention.",
    },
    {
      id: "bolt",
      name: "Bolt",
      avatar: "Bolt",
      notes: "",
      model: null,
      instructions:
        "Help me think through software projects and turn bugs and ideas into clear coding tasks.",
    },
    {
      id: "scout",
      name: "Scout",
      avatar: "Scout",
      notes: "",
      model: null,
      instructions:
        "Help me plan trips and outings around my time, budget and interests. Ask for missing details. Flag prices and hours I should verify.",
    },
    {
      id: "clover",
      name: "Clover",
      avatar: "Clover",
      notes: "",
      model: null,
      instructions:
        "Help me study. Ask one practice question at a time, wait for my answer and give a hint before revealing the solution.",
    },
  ],
};

export function writePrivate(path: string, data: string | Buffer) {
  const temp = path + "." + NodeCrypto.randomUUID();
  NodeFS.writeFileSync(temp, data, { flag: "wx", mode: 0o600, flush: true });
  NodeFS.renameSync(temp, path);
}

type Environment = { environmentId: string };
export class Library {
  readonly #file: string;
  data: LocalData;
  constructor(file: string, ...previous: string[]) {
    this.#file = file;
    const source = [file, ...previous].find((file) => NodeFS.existsSync(file));
    this.data = source
      ? LocalData.parse(JSON.parse(NodeFS.readFileSync(source, "utf8")))
      : structuredClone(initial);
  }

  private commit(patch: Partial<LocalData>) {
    const next = { ...this.data, ...patch };
    try {
      writePrivate(this.#file, JSON.stringify(next));
    } catch {
      throw new Problem("Couldn’t save changes to this Mac. Check available space and try again.");
    }
    this.data = next;
  }

  bot(id: string): Bot {
    const found = this.data.bots.find((bot) => bot.id === id);
    if (!found) throw new Problem("That bot is no longer available.");
    return found;
  }

  link(id: string, host: Environment): Link {
    const found = this.data.links.find(
      (link) => link.id === id && link.environmentId === host.environmentId,
    );
    if (!found) throw new Problem("This task is unavailable on the current T3 connection.");
    return found;
  }

  choose(botId: string, linkId: string | null) {
    this.bot(botId);
    if (linkId && !this.data.links.some((link) => link.botId === botId && link.id === linkId)) {
      throw new Problem("This thread belongs to another bot.");
    }
    this.commit({
      selectedBot: botId,
      selectedLink: linkId,
      links: this.seen(botId, activeChat(this.data, botId)?.id, linkId),
    });
  }

  private seen(botId: string, chatId?: string, linkId?: string | null) {
    const belongs = inChat(botId, chatId);
    return this.data.links.map((link) =>
      (belongs(link) || link.id === linkId) && link.delivery?.unread
        ? { ...link, delivery: { ...link.delivery, unread: false } }
        : link,
    );
  }

  markVisible() {
    const { selectedBot, links } = this.data;
    const next = this.seen(
      selectedBot,
      activeChat(this.data, selectedBot)?.id,
      this.data.selectedLink,
    );
    if (next.some((item, i) => item !== links[i])) this.commit({ links: next });
  }

  deliver(id: string, key: string, visible: boolean) {
    const { links, selectedBot } = this.data;
    const link = links.find((item) => item.id === id);
    if (!link || link.delivery?.key === key) return;
    const here =
      this.data.selectedLink === id ||
      inChat(selectedBot, activeChat(this.data, selectedBot)?.id)(link);
    const delivery = { key, at: Date.now(), unread: !visible || !here };
    this.commit({ links: links.map((item) => (item.id === id ? { ...link, delivery } : item)) });
    if (delivery.unread) return link;
  }

  settings(theme: LocalData["theme"], notifications: boolean) {
    this.commit({ theme, notifications });
  }

  saveBot(bot: Bot) {
    const index = this.data.bots.findIndex((item) => item.id === bot.id);
    if (index === -1) {
      this.commit({ bots: [...this.data.bots, bot], selectedBot: bot.id, selectedLink: null });
    } else {
      this.commit({ bots: this.data.bots.with(index, bot) });
    }
  }

  deleteBot(botId: string) {
    this.bot(botId);
    const bots = this.data.bots.filter((bot) => bot.id !== botId);
    if (!bots.length) throw new Problem("Keep at least one bot.");
    if (this.data.pending.some((item) => item.botId === botId)) {
      throw new Problem("Resolve pending task launches first.");
    }
    this.commit({
      bots,
      chats: this.data.chats.filter((chat) => chat.botId !== botId),
      messages: this.data.messages.filter((item) => item.botId !== botId),
      links: this.data.links.filter((link) => link.botId !== botId),
      ...(this.data.selectedBot === botId ? { selectedBot: bots[0]!.id, selectedLink: null } : {}),
    });
  }

  checkChat(botId: string, chatId?: string) {
    this.bot(botId);
    if (chatId && !this.data.chats.some((item) => item.id === chatId && item.botId === botId)) {
      throw new Problem("This conversation isn’t available for this bot.");
    }
  }

  newChat(botId: string) {
    this.bot(botId);
    const chat = { id: NodeCrypto.randomUUID(), botId, title: "", selected: true };
    const chats = this.data.chats.map((item) =>
      item.botId === botId && item.selected ? { ...item, selected: false } : item,
    );
    this.commit({ chats: [chat, ...chats], selectedBot: botId, selectedLink: null });
    return chat;
  }

  openChat(botId: string, chatId?: string) {
    this.checkChat(botId, chatId);
    const chats = this.data.chats.map((item) =>
      item.botId === botId ? { ...item, selected: item.id === chatId } : item,
    );
    this.commit({ chats, selectedBot: botId, selectedLink: null, links: this.seen(botId, chatId) });
  }

  renameChat(botId: string, chatId: string, title: string) {
    this.checkChat(botId, chatId);
    this.commit({
      chats: this.data.chats.map((item) => (item.id === chatId ? { ...item, title } : item)),
    });
  }

  deleteChat(botId: string, chatId: string) {
    this.checkChat(botId, chatId);
    const belongs = inChat(botId, chatId);
    if (this.data.pending.some(belongs)) throw new Problem("Resolve pending task launches first.");
    this.commit({
      chats: this.data.chats.filter((item) => item.id !== chatId),
      messages: this.data.messages.filter((item) => !belongs(item)),
      links: this.data.links.map((item) => (belongs(item) ? { ...item, chatId: undefined } : item)),
    });
  }

  clear(botId: string, chatId?: string) {
    this.checkChat(botId, chatId);
    const belongs = inChat(botId, chatId);
    this.commit({ messages: this.data.messages.filter((item) => !belongs(item)) });
  }

  message(
    botId: string,
    role: PrivateMessage["role"],
    text: string,
    details: Pick<
      PrivateMessage,
      "chatId" | "proposal" | "brief" | "memory" | "engine" | "document" | "unanswered"
    > = {},
  ) {
    const { chatId } = details;
    this.checkChat(botId, chatId);
    const message = {
      ...details,
      id: NodeCrypto.randomUUID(),
      createdAt: Date.now(),
      botId,
      role,
      text,
    };
    const chats =
      chatId && role === "user"
        ? this.data.chats.map((chat) =>
            chat.id === chatId && !chat.title
              ? { ...chat, title: text.trim().replace(/\s+/g, " ").slice(0, 60) }
              : chat,
          )
        : this.data.chats;
    const messages = [...this.data.messages];
    if (role === "assistant") {
      const index = messages.findLastIndex(inChat(botId, chatId));
      const request = messages[index];
      if (request?.unanswered && request.engine === details.engine) {
        messages[index] = { ...request, unanswered: undefined };
      }
    }
    messages.push(message);
    this.commit({ chats, messages });
  }

  document(id: string) {
    const item = this.data.messages.find(
      (message) => message.id === id && message.botId === this.data.selectedBot,
    );
    if (!item || !isFileMessage(item)) throw new Problem("That file is no longer available.");
    return item.document;
  }

  bookmark(botId: string, chatId: string | undefined, messageId: string, saved: boolean) {
    const messages = this.data.messages;
    const index = messages.findIndex(
      (item) => item.id === messageId && inChat(botId, chatId)(item),
    );
    const message = messages[index];
    if (!message || message.role !== "assistant" || message.proposal)
      throw new Problem("This reply is no longer available.");
    this.commit({ messages: messages.with(index, { ...message, saved }) });
  }

  remember(botId: string, note: string) {
    const bot = this.bot(botId);
    if (bot.notes.split("\n").includes(note)) return;
    const notes = [bot.notes.trim(), note].filter(Boolean).join("\n");
    if (notes.length > 6000) throw new Problem("Make room in this bot’s notes first.");
    this.saveBot({ ...bot, notes });
  }

  private checkProposal(botId: string, chatId: string | undefined, id: string) {
    const item = this.data.messages.find((message) => message.id === id);
    if (!item?.proposal || !inChat(botId, chatId)(item)) {
      throw new Problem("That suggestion is no longer available.");
    }
    if (this.data.pending.some((entry) => entry.proposalId === id)) {
      throw new Problem("Check the pending task before trying again.");
    }
  }

  dismissProposal(botId: string, chatId: string | undefined, id: string) {
    this.checkProposal(botId, chatId, id);
    this.commit({ messages: this.data.messages.filter((item) => item.id !== id) });
  }

  begin(
    botId: string,
    host: Environment & { grantId: string },
    project: string,
    task: Task,
    chatId?: string,
    proposalId?: string,
  ): PendingLaunch {
    this.checkChat(botId, chatId);
    if (proposalId) this.checkProposal(botId, chatId, proposalId);
    if (
      this.data.pending.some(
        (entry) =>
          entry.botId === botId &&
          entry.task.projectId === task.projectId &&
          entry.task.message === task.message,
      )
    )
      throw new Problem("This request is already pending. Check its status before trying again.");
    const pending: PendingLaunch = {
      ...(proposalId ? { proposalId } : {}),
      ...(chatId ? { chatId } : {}),
      id: NodeCrypto.randomUUID(),
      botId,
      environmentId: host.environmentId,
      grantId: host.grantId,
      project,
      task,
      createdAt: Date.now(),
    };
    this.commit({ pending: [...this.data.pending, pending] });
    return pending;
  }

  forgetPending(id: string) {
    this.commit({ pending: this.data.pending.filter((entry) => entry.id !== id) });
  }

  finish(entry: PendingLaunch, target: Target): Link {
    if (
      entry.task.projectId !== target.projectId ||
      !this.data.pending.some((item) => item.id === entry.id)
    ) {
      throw new Problem(
        "This launch doesn’t match a pending task. Check T3 before starting another.",
      );
    }
    const { id, botId, environmentId, project, createdAt } = entry;
    const existing = this.data.links.find(
      (link) => link.environmentId === environmentId && link.threadId === target.threadId,
    );
    const link = existing ?? {
      chatId: entry.chatId,
      id,
      botId,
      environmentId,
      project,
      createdAt,
      title: entry.task.title,
      projectId: target.projectId,
      threadId: target.threadId,
    };
    this.commit({
      links: existing ? this.data.links : [...this.data.links, link],
      messages: this.data.messages.filter((item) => item.id !== entry.proposalId),
      pending: this.data.pending.filter((item) => item.id !== id),
    });
    return link;
  }

  attach(
    botId: string,
    host: Environment,
    project: string,
    row: Target & { title: string },
    chatId?: string,
  ) {
    this.checkChat(botId, chatId);
    const previous = this.data.links.find(
      (link) => link.threadId === row.threadId && link.environmentId === host.environmentId,
    );
    if (previous)
      throw new Problem("This thread is already linked to " + this.bot(previous.botId).name + ".");
    const link: Link = {
      chatId,
      id: NodeCrypto.randomUUID(),
      botId,
      environmentId: host.environmentId,
      project,
      createdAt: Date.now(),
      projectId: row.projectId,
      threadId: row.threadId,
      title: row.title,
    };
    this.commit({ links: [...this.data.links, link], selectedBot: botId, selectedLink: link.id });
    return link;
  }

  unlink(id: string) {
    this.commit({
      links: this.data.links.filter((link) => link.id !== id),
      ...(id === this.data.selectedLink ? { selectedLink: null } : {}),
    });
  }

  disconnect() {
    const bots = this.data.bots.map((bot) => ({ ...bot, codingModel: undefined }));
    this.commit({ bots, links: [], pending: [], selectedLink: null });
  }
}
