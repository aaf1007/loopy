import type { Feed, Link } from "./domain.ts";
import { Offline, Problem, reason, SignInRequired } from "./problem.ts";
import type { T3 } from "./t3/client.ts";
import {
  isWorking,
  mergeMessages,
  threadState,
  threadURL,
  type Page,
  type Thread,
} from "./t3/thread.ts";

const previewLimit = 1200;

type Source = Pick<T3, "read" | "wait" | "question">;
type Listener = {
  update: () => void;
  attention: (state: string, key: string) => void;
  lost: (error: Offline | SignInRequired) => void;
};

function attentionKey(thread: Thread | null) {
  if (!thread) return null;
  const run = thread.latestRunId ?? thread.runCount;
  if (thread.pendingRequestCount)
    return JSON.stringify([run, thread.pendingQuestionRequestIds?.[0] ?? "approval"]);
  if (isWorking(thread.status) || thread.status === "idle") return null;
  return JSON.stringify([run, thread.status]);
}

export class Watch {
  readonly link: Link;
  readonly #source: Source;
  readonly #listener: Listener;
  #timer?: NodeJS.Timeout;
  #version = 0;
  #closed = false;
  #focused = false;
  #reading = false;
  feed: Feed = { thread: null, openURL: null, preview: "", messages: [], earlier: false };

  constructor(link: Link, source: Source, listener: Listener) {
    this.link = link;
    this.#source = source;
    this.#listener = listener;
  }

  close() {
    this.#closed = true;
    this.#version++;
    clearTimeout(this.#timer);
  }

  focus(focused: boolean) {
    this.#focused = focused;
    if (!focused) this.feed = { ...this.feed, messages: [], earlier: false };
    return this.refresh();
  }

  get idle() {
    const { thread, error } = this.feed;
    return (
      !this.#closed &&
      !this.#reading &&
      !this.#focused &&
      !error &&
      !!thread &&
      !thread.pendingRequestCount &&
      !isWorking(thread.status)
    );
  }

  async refresh() {
    if (this.#closed) return;
    clearTimeout(this.#timer);
    const version = ++this.#version;
    this.#reading = true;
    const before = this.feed;
    const last = before.messages.at(-1);
    // T3 edits the final item in place while a reply streams.
    const options = !this.#focused
      ? { limit: 4, maxCharsPerItem: previewLimit }
      : last
        ? { afterPosition: last.position - 1 }
        : {};
    try {
      let page = await this.#source.read(this.link, options);
      if (this.#version !== version) return;
      const rolledBack =
        page.thread.itemCount < (before.thread?.itemCount ?? 0) ||
        (page.thread.status === "rolled_back" && before.thread?.status !== "rolled_back");
      if (rolledBack && last) page = await this.#source.read(this.link);
      if (this.#version !== version) return;
      const { thread, items } = page;
      const requestId = thread.pendingQuestionRequestIds?.[0];
      const question = requestId
        ? before.question?.requestId === requestId
          ? before.question
          : await this.#source.question(this.link, requestId).catch(() => undefined)
        : undefined;
      if (this.#version !== version) return;
      const reply = items.findLast(
        (item) =>
          item.runId === thread.latestRunId &&
          item.type === "assistant_message" &&
          item.text?.trim(),
      );
      const sameRun = !rolledBack && before.thread?.latestRunId === thread.latestRunId;
      const text = reply?.text?.trim();
      const preview = text?.slice(0, previewLimit) ?? (sameRun ? before.preview : "");
      const previewTruncated = text
        ? reply?.textTruncated || text.length > previewLimit
        : sameRun && !!before.previewTruncated;
      const current = this.feed;
      const tail = current.messages.at(-1);
      const messages = !this.#focused
        ? []
        : !tail || rolledBack
          ? items
          : mergeMessages(
              current.messages,
              items.filter(
                (item) =>
                  !(
                    item.itemId === tail.itemId &&
                    item.updatedAt === tail.updatedAt &&
                    item.textTruncated &&
                    (tail.text?.length ?? 0) > (item.text?.length ?? 0)
                  ),
              ),
            );
      this.feed = {
        thread,
        question,
        messages,
        preview,
        previewTruncated,
        openURL: threadURL(this.link.environmentId, this.link.threadId, thread.link),
        earlier:
          this.#focused && (tail && !rolledBack ? current.earlier : page.earlierPosition != null),
      };
      const event = attentionKey(thread);
      if (event && event !== attentionKey(before.thread)) {
        this.#listener.attention(threadState(thread), event);
      }
      if (
        before.thread?.updatedAt !== thread.updatedAt ||
        before.thread?.status !== thread.status ||
        before.thread?.latestRunId !== thread.latestRunId ||
        before.preview !== preview ||
        !!before.previewTruncated !== previewTruncated ||
        before.question !== question ||
        before.error ||
        before.messages.length !== messages.length ||
        before.thread?.pendingRequestCount !== thread.pendingRequestCount ||
        before.thread?.pendingQuestionRequestIds?.[0] !== requestId ||
        last?.updatedAt !== messages.at(-1)?.updatedAt ||
        last?.status !== messages.at(-1)?.status
      ) {
        this.#listener.update();
      }
      this.#schedule(version, page);
    } catch (error) {
      if (version !== this.#version) return;
      if (error instanceof Offline || error instanceof SignInRequired) this.#listener.lost(error);
      else {
        this.feed = { ...this.feed, error: reason(error) };
        this.#listener.update();
      }
    } finally {
      if (version === this.#version) this.#reading = false;
    }
  }

  async earlier() {
    const first = this.feed.messages[0];
    if (!first || !this.feed.earlier || !this.#focused) return;
    const page = await this.#source.read(this.link, { beforePosition: first.position });
    if (this.#closed || !this.#focused || first.itemId !== this.feed.messages[0]?.itemId) return;
    this.feed = {
      ...this.feed,
      earlier: page.earlierPosition != null,
      messages: mergeMessages(page.items, this.feed.messages),
    };
    this.#listener.update();
  }

  async moreText(itemId: string) {
    const item = this.feed.messages.find((message) => message.itemId === itemId);
    if (!item?.textTruncated || item.nextTextOffset == null) return;
    const { items } = await this.#source.read(this.link, {
      itemId,
      textOffset: item.nextTextOffset,
    });
    if (this.#closed || !this.#focused) return;
    const next = items.find((part) => part.itemId === itemId);
    const current = this.feed.messages.find((message) => message.itemId === itemId);
    if (
      !next ||
      current?.nextTextOffset !== item.nextTextOffset ||
      next.updatedAt !== item.updatedAt
    ) {
      throw new Problem("The reply changed. Refresh it before loading more.");
    }
    this.feed = {
      ...this.feed,
      messages: mergeMessages(this.feed.messages, [
        { ...next, text: (item.text ?? "") + (next.text ?? "") },
      ]),
    };
    this.#listener.update();
  }

  #schedule(version: number, page: Page) {
    if (version !== this.#version) return;
    const { thread } = page;
    const working = isWorking(thread.status);
    const refresh = () => void this.refresh();
    if (this.#focused) {
      this.#timer = setTimeout(refresh, page.hasMore ? 0 : working ? 1250 : 5500);
      return;
    }
    if (thread.pendingRequestCount) {
      this.#timer = setTimeout(refresh, 10000);
      return;
    }
    if (!working) return;
    if (!thread.activeRunId) {
      this.#timer = setTimeout(refresh, 3000);
      return;
    }
    // An external MCP client has no completion callback. Long-wait only on active runs.
    void this.#source
      .wait(this.link, thread.activeRunId)
      .catch(() => undefined)
      .then(() => {
        if (version === this.#version) this.#timer = setTimeout(refresh, 500);
      });
  }
}
