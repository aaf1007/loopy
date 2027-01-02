import type { reply as subscriptionReply } from "./subscription.ts";
import { chat, finish, prompt } from "./assistant.ts";
import { streamingText } from "./documents.ts";
import { suggestHandoff } from "./handoff.ts";
import { activeChat, inChat } from "./chats.ts";
import { Connection, type Vault } from "./connection.ts";
import type { Browse, Command, Link, PendingLaunch, Snapshot, Update } from "./domain.ts";
import { Library } from "./library.ts";
import { Offline, Problem, reason, SignInRequired } from "./problem.ts";
import { Refused, type T3 } from "./t3/client.ts";
import { Watch } from "./watch.ts";

interface Shell {
  ollama: { connect(): Promise<typeof fetch> };
  subscription: typeof subscriptionReply;
  open: (url: string) => Promise<void>;
  update: (state: Update) => void;
  notify: (state: string, link: Link) => void;
  vault: Vault;
}

export class Messenger {
  readonly #library: Library;
  readonly #shell: Shell;
  readonly #connection: Connection;
  readonly #watches = new Map<string, Watch>();
  readonly #pending = new Set<string>();
  readonly #replies = new Map<string, { botId: string; text: string; cancel: AbortController }>();
  #catalog: Pick<Snapshot, "providers" | "projects"> = { providers: [], projects: [] };
  #notice?: string;
  #visible = true;
  #closed = false;
  #checkIdle?: NodeJS.Timeout;
  #lastChecked = 0;

  constructor(library: Library, shell: Shell) {
    this.#library = library;
    this.#shell = shell;
    this.#connection = new Connection({
      vault: shell.vault,
      open: shell.open,
      update: () => this.#emit(),
      notice: (message) => {
        this.#notice = message;
        this.#emit();
      },
      suspend: () => {
        clearInterval(this.#checkIdle);
        for (const watch of this.#watches.values()) watch.close();
        this.#watches.clear();
        this.#catalog = { projects: [], providers: [] };
      },
      ready: (client) => {
        // Also pick up tasks resumed directly in T3, with one preview read per tick at most.
        this.#checkIdle = setInterval(() => this.#nextPreview(), 8_000);
        void this.#refreshCatalog(client).catch((error) => this.#failure(client, error));
        for (const link of library.data.links) {
          if (link.environmentId === client.host.environmentId) this.#watch(client, link);
        }
        for (const entry of library.data.pending) {
          if (entry.grantId === client.grantId && !this.#pending.has(entry.id)) {
            void this.#recover(client, entry, false).catch((error) => this.#failure(client, error));
          }
        }
      },
    });
  }

  async restore() {
    await this.#connection.restore();
  }

  close() {
    this.#closed = true;
    this.#connection.close();
    for (const reply of this.#replies.values()) reply.cancel.abort();
  }

  snapshot(): Snapshot {
    return {
      local: this.#library.data,
      host: this.#connection.view,
      ...this.#catalog,
      feeds: Object.fromEntries(Array.from(this.#watches, ([id, watch]) => [id, watch.feed])),
      replies: Object.fromEntries(Array.from(this.#replies, ([id, reply]) => [id, reply.text])),
      sending: [...this.#pending],
      notice: this.#notice,
    };
  }
  #emit() {
    if (!this.#closed && this.#visible) this.#shell.update(this.snapshot());
  }

  #failure(client: T3, error: unknown) {
    if (!this.#connection.current(client)) return;
    if (error instanceof Offline || error instanceof SignInRequired) this.#connection.lost(error);
    else {
      this.#notice = reason(error);
      this.#emit();
    }
  }

  async #refreshCatalog(client: T3) {
    const catalog = await client.catalog();
    if (!this.#connection.current(client)) return;
    this.#catalog = catalog;
    this.#emit();
  }

  #project(projectId: string) {
    const project = this.#catalog.projects.find((item) => item.id === projectId);
    if (!project) throw new Problem("Choose an available project from T3.");
    return project;
  }

  #watch(client: T3, link: Link) {
    if (this.#watches.has(link.id)) return;
    const watch = new Watch(link, client, {
      update: () => this.#emit(),
      attention: (state, key) => {
        try {
          const changed = this.#library.deliver(link.id, key, this.#visible);
          if (changed && this.#library.data.notifications) this.#shell.notify(state, changed);
        } catch (error) {
          this.#notice = reason(error);
        }
      },
      lost: (error) => this.#failure(client, error),
    });
    this.#watches.set(link.id, watch);
    void watch.focus(this.#visible && this.#library.data.selectedLink === link.id);
  }

  #unwatch(linkId: string) {
    this.#watches.get(linkId)?.close();
    this.#watches.delete(linkId);
  }

  #nextPreview() {
    if (!this.#visible || this.#closed) return;
    const candidates = [...this.#watches.values()].filter((watch) => watch.idle);
    if (candidates.length) void candidates[this.#lastChecked++ % candidates.length]!.refresh();
  }

  #select(botId: string, linkId: string | null) {
    const previous = this.#library.data.selectedLink;
    const previousBot = this.#library.data.selectedBot;
    this.#library.choose(botId, linkId);
    if (previous && previous !== linkId) void this.#watches.get(previous)?.focus(false);
    if (linkId) void this.#watches.get(linkId)?.focus(this.#visible);
    else if (previousBot !== botId) this.#nextPreview();
  }

  visible(visible: boolean) {
    if (this.#closed || this.#visible === visible) return;
    this.#visible = visible;
    const { selectedLink } = this.#library.data;
    if (selectedLink) void this.#watches.get(selectedLink)?.focus(visible);
    else if (visible) this.#nextPreview();
    if (visible && this.#connection.view.state === "offline") void this.#connection.connect();
    if (visible) {
      try {
        this.#library.markVisible();
      } catch (error) {
        this.#notice = reason(error);
      }
      this.#emit();
    }
  }

  async browse(input: Browse) {
    const client = this.#connection.require(input.environmentId);
    this.#project(input.projectId);
    const result = await client.list(input.projectId, input.cursor, input.title).catch((error) => {
      if (error instanceof Offline || error instanceof SignInRequired) this.#failure(client, error);
      throw error;
    });
    if (!this.#connection.current(client))
      throw new Problem("T3 connection changed. Reopen the project.");
    return result;
  }

  async #exclusive(id: string, action: () => Promise<void>) {
    if (this.#pending.has(id)) throw new Problem("That request is already in progress.");
    this.#pending.add(id);
    this.#emit();
    try {
      await action();
    } finally {
      this.#pending.delete(id);
      this.#emit();
    }
  }

  async #recover(client: T3, entry: PendingLaunch, manual: boolean) {
    if (client.grantId !== entry.grantId) {
      throw new Problem(
        "Sign-in changed. Link the existing thread from T3 before dismissing this request.",
      );
    }
    await this.#exclusive(entry.id, async () => {
      const found = await client.recover(entry.task.projectId, entry.id);
      if (!this.#connection.current(client)) return;
      if (found) this.#watch(client, this.#library.finish(entry, found));
      else if (manual)
        throw new Problem(
          "T3 hasn’t confirmed this request yet. Check the project in T3 before starting another.",
        );
    });
  }

  async #launch(client: T3, command: Extract<Command, { type: "launch" }>) {
    const { botId, task } = command;
    const project = this.#project(task.projectId);
    if (!client.canWrite) throw new Problem("Connect with supervised access to create a thread.");
    const entry = this.#library.begin(
      botId,
      {
        environmentId: client.host.environmentId,
        grantId: client.grantId,
      },
      project.title,
      task,
      command.chatId,
      command.proposalId,
    );
    await this.#exclusive(entry.id, async () => {
      try {
        const result = await client.launch(task, entry.id);
        if (this.#connection.current(client))
          this.#watch(client, this.#library.finish(entry, result));
      } catch (error) {
        if (error instanceof Refused) this.#library.forgetPending(entry.id);
        throw error;
      }
    });
  }

  async #chat(command: Extract<Command, { type: "message" }>) {
    const { botId, chatId, text, intent } = command;
    const replyKey = chatId ?? botId;
    const bot = this.#library.bot(botId);
    const { subscription } = bot;
    const engine = subscription?.engine;
    if (
      engine !== command.subscription?.engine ||
      subscription?.model !== command.subscription?.model ||
      subscription?.shareNotes !== command.subscription?.shareNotes
    )
      throw new Problem(
        "The bot’s model settings changed. Check the destination before sending again.",
      );
    if (this.#replies.has(replyKey)) throw new Problem("This bot is already replying.");
    this.#library.checkChat(botId, chatId);
    const automatic = intent === "chat" && !command.brief;
    if (automatic && /^(?:please )?remember(?: that)?[.!]?$/i.test(text)) {
      throw new Problem("Tell me what you’d like me to remember.");
    }
    const note =
      automatic &&
      !text.endsWith("?") &&
      /^(?:please )?remember (?:that )?(.+)$/i.exec(text)?.[1]?.trim();
    if (note) {
      this.#library.remember(botId, note);
      this.#library.message(botId, "user", text, { chatId });
      const saved =
        subscription && !subscription.shareNotes
          ? "I saved this note on your Mac. To use it in replies, turn on sharing for bot notes in the model picker."
          : "I’ll remember that across our conversations.";
      this.#library.message(botId, "assistant", saved, {
        chatId,
        memory: true,
      });
      this.#emit();
      return;
    }
    const handoff = automatic && suggestHandoff(text, this.#catalog.projects);
    if (handoff) {
      const project = this.#catalog.projects.find((item) => item.id === handoff.projectId);
      this.#library.message(botId, "user", text, { chatId });
      this.#library.message(
        botId,
        "assistant",
        project
          ? "I can work on this in a separate copy of " + project.title + " with T3."
          : "I can ask T3 to work on this. Which project should I use?",
        { proposal: { title: handoff.title, message: handoff.message }, chatId },
      );
      this.#emit();
      return;
    }
    if (command.brief && intent === "draft")
      throw new Problem("Remove the private attachment before drafting a coding task.");
    const reply = { botId, text: "", cancel: new AbortController() };
    this.#replies.set(replyKey, reply);
    this.#emit();
    try {
      const request = subscription ? undefined : await this.#shell.ollama.connect();
      if (reply.cancel.signal.aborted) return;
      const belongs = inChat(botId, chatId);
      const lastMessage = this.#library.data.messages.findLast(belongs);
      const retry =
        lastMessage?.role === "user" &&
        lastMessage.engine === engine &&
        lastMessage.text === text &&
        lastMessage.brief?.name === command.brief?.name &&
        lastMessage.brief?.text === command.brief?.text;
      if (!retry) {
        this.#library.message(botId, "user", text, {
          chatId,
          brief: command.brief,
          engine,
          unanswered: true,
        });
        this.#emit();
      }
      let last = 0;
      const history = this.#library.data.messages.filter(belongs);
      const mode = intent === "draft" ? "draft" : "chat";
      const stream = (part: string) => {
        if (mode === "draft" || reply.cancel.signal.aborted) return;
        reply.text = streamingText(part);
        const { selectedBot } = this.#library.data;
        if (
          this.#visible &&
          !this.#closed &&
          activeChat(this.#library.data, botId)?.id === chatId &&
          selectedBot === botId &&
          Date.now() - last > 75
        ) {
          this.#shell.update({ replyKey, reply: reply.text });
          last = Date.now();
        }
      };
      const result = subscription
        ? finish(
            await this.#shell.subscription(
              subscription,
              prompt(bot, history, mode),
              reply.cancel.signal,
              stream,
            ),
            mode,
          )
        : await chat(bot, history, reply.cancel.signal, stream, request, mode);
      if (!reply.cancel.signal.aborted)
        this.#library.message(botId, "assistant", result.text, {
          engine,
          document: result.document,
          proposal: result.proposal,
          chatId,
        });
    } catch (error) {
      if (!reply.cancel.signal.aborted) throw error;
    } finally {
      this.#replies.delete(replyKey);
      this.#emit();
    }
  }

  async run(command: Command): Promise<void> {
    const library = this.#library;
    const connection = this.#connection;
    const previous = library.data.selectedLink;
    switch (command.type) {
      case "connect":
        return connection.connect(command.endpoint);
      case "retry":
        return connection.connect();
      case "cancelConnect":
        return connection.cancel();
      case "disconnect":
        if (this.#pending.size)
          throw new Problem("Wait for the current request before disconnecting.");
        connection.disconnect();
        library.disconnect();
        break;
      case "choose":
        this.#select(command.botId, command.linkId);
        break;
      case "newChat":
      case "openChat":
        if (command.type === "newChat") library.newChat(command.botId);
        else library.openChat(command.botId, command.chatId);
        if (previous) void this.#watches.get(previous)?.focus(false);
        break;
      case "renameChat":
        library.renameChat(command.botId, command.chatId, command.title);
        break;
      case "deleteChat":
        if (this.#replies.has(command.chatId)) throw new Problem("Stop the reply first.");
        library.deleteChat(command.botId, command.chatId);
        break;
      case "settings":
        library.settings(command.theme, command.notifications);
        break;
      case "saveBot":
        if ([...this.#replies.values()].some((reply) => reply.botId === command.bot.id))
          throw new Problem("Wait for this bot’s reply or stop it before changing its settings.");
        library.saveBot(command.bot);
        if (previous && !library.data.selectedLink) void this.#watches.get(previous)?.focus(false);
        break;
      case "deleteBot":
      case "clear": {
        if (command.type === "clear") {
          if (this.#replies.has(command.chatId ?? command.botId))
            throw new Problem("Stop the reply first.");
          library.clear(command.botId, command.chatId);
        } else {
          if ([...this.#replies.values()].some((reply) => reply.botId === command.botId)) {
            throw new Problem("Stop the reply first.");
          }
          const links = library.data.links.filter((link) => link.botId === command.botId);
          if (links.some((link) => this.#pending.has(link.id)))
            throw new Problem("Wait for the current request.");
          library.deleteBot(command.botId);
          for (const link of links) this.#unwatch(link.id);
        }
        break;
      }
      case "bookmark":
        library.bookmark(command.botId, command.chatId, command.messageId, command.saved);
        break;
      case "dismissProposal":
        library.dismissProposal(command.botId, command.chatId, command.proposalId);
        break;
      case "dismissNotice":
        this.#notice = undefined;
        break;
      case "message":
        return this.#chat(command);
      case "cancelReply":
        library.checkChat(command.botId, command.chatId);
        this.#replies.get(command.chatId ?? command.botId)?.cancel.abort();
        break;
      case "forgetPending":
        if (this.#pending.has(command.requestId))
          throw new Problem("Wait for this launch to finish.");
        library.forgetPending(command.requestId);
        break;
      case "unlink":
        if (this.#pending.has(command.linkId)) throw new Problem("Wait for the current request.");
        library.unlink(command.linkId);
        this.#unwatch(command.linkId);
        break;
      default: {
        const client = connection.require(
          "environmentId" in command ? command.environmentId : undefined,
        );
        try {
          switch (command.type) {
            case "catalog":
              return await this.#refreshCatalog(client);
            case "launch":
              return await this.#launch(client, command);
            case "recover": {
              const entry = library.data.pending.find((item) => item.id === command.requestId);
              if (entry) await this.#recover(client, entry, true);
              return;
            }
            case "attach": {
              const project = this.#project(command.projectId);
              const page = await client.read(command, { limit: 1 });
              if (!connection.current(client)) return;
              const link = library.attach(
                command.botId,
                client.host,
                project.title,
                page.thread,
                command.chatId,
              );
              if (previous) void this.#watches.get(previous)?.focus(false);
              this.#watch(client, link);
              break;
            }
            default: {
              const link = library.link(command.linkId, client.host);
              const watch = this.#watches.get(link.id);
              if (!watch) throw new Problem("Refresh this thread.");
              switch (command.type) {
                case "open":
                  if (!watch.feed.openURL) throw new Problem("No T3 link is available.");
                  return await this.#shell.open(watch.feed.openURL);
                case "refresh":
                  return await watch.refresh();
                case "earlier":
                  return await watch.earlier();
                case "moreText":
                  return await watch.moreText(command.itemId);
                case "send":
                case "interrupt":
                case "answer":
                  return await this.#exclusive(link.id, async () => {
                    if (command.type === "send")
                      await client.send(link, command.message, command.requestId);
                    if (command.type === "interrupt") await client.interrupt(link, command.runId);
                    if (command.type === "answer")
                      await client.answer(link, command.requestId, command.answers);
                    await watch.refresh();
                  });
              }
            }
          }
        } catch (error) {
          if (error instanceof Offline || error instanceof SignInRequired)
            this.#failure(client, error);
          throw error;
        }
      }
    }
    this.#emit();
  }
}
