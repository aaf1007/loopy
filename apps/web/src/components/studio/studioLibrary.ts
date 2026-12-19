import {
  StudioGraph,
  studioFormat,
  type ModelSelection,
  type ProjectId,
  type StudioDocument,
  type StudioSummary,
  type StudioWriteInput,
  type StudioWriteResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { randomUUID } from "~/lib/utils";
import { emptyHistory, type History, type Graph } from "./studio.logic";

const validGraph = Schema.is(StudioGraph);

export type StoragePort = {
  list: (after?: string) => Promise<readonly StudioSummary[] | null>;
  get: (id: string) => Promise<StudioDocument | null | undefined>;
  write: (input: StudioWriteInput) => Promise<StudioWriteResult | null>;
};
type Result = StudioWriteResult | { status: "failed" };
type Draft = {
  history: History;
  base: Graph;
  summary?: StudioSummary;
  busy?: boolean;
  issue?: Exclude<Result["status"], "saved">;
  retry?: StudioWriteInput;
};
function draft(history = emptyHistory, summary?: StudioSummary): Draft {
  return { history, base: history.present, ...(summary ? { summary } : {}) };
}
export function dirty(d: Draft) {
  return d.history.present !== d.base || !!d.busy || !!d.issue;
}
/** A request for Ask Agent, handed from the New Workflow dialog to the canvas that opens. */
export type StudioIntent = { id: string; question: string; model?: ModelSelection | undefined };
/** The untitled draft holds work that exists only in this window. */
export function unsavedDraft(state: ReturnType<StudioLibrary["snapshot"]>) {
  const d = state.docs.get("");
  return (
    !!d &&
    (dirty(d) || !!d.history.past.length || !!d.history.future.length || state.creations.has(""))
  );
}

export class StudioLibrary {
  private readonly docs = new Map<string, Draft>([["", draft()]]);
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private refreshId = 0;
  private disposed = false;
  private requested: string | null | undefined;
  private readonly creations = new Map<string, StudioWriteInput>();
  private readonly saving = new Set<string>();
  last: string | null | undefined;
  remember(id: string | null) {
    if (this.last === id) return;
    this.last = id;
    for (const [key, doc] of this.docs) {
      if (this.docs.size <= 9) break;
      if (key && key !== id && !dirty(doc) && !this.creations.has(key)) this.docs.delete(key);
    }
    this.emit();
  }
  items: readonly StudioSummary[] | undefined;
  error = false;
  private intent: StudioIntent | undefined;
  constructor(
    private readonly projectId: ProjectId,
    private readonly port: StoragePort,
  ) {}
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private readSnapshot() {
    return {
      items: this.items,
      last: this.last,
      error: this.error,
      docs: new Map(this.docs),
      creations: new Map(this.creations),
      intent: this.intent,
    };
  }
  private state = this.readSnapshot();
  snapshot = () => this.state;
  private emit() {
    this.state = this.readSnapshot();
    for (const notify of this.listeners) notify();
  }
  document(id: string) {
    return this.docs.get(id);
  }
  pending() {
    return (
      this.saving.size > 0 || this.creations.size > 0 || Array.from(this.docs.values()).some(dirty)
    );
  }
  dispose() {
    this.disposed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.docs.clear();
    this.creations.clear();
  }
  private commit(summary: StudioSummary) {
    this.items = [summary, ...(this.items ?? []).filter((s) => s.id !== summary.id)];
    this.error = false;
  }
  /** Queue a question for the canvas that opens `intent.id` next. */
  request(intent: StudioIntent) {
    this.intent = intent;
    this.emit();
  }
  /** Hand a queued question out once, so a remounted canvas never asks twice. */
  take(intent: StudioIntent) {
    if (this.intent !== intent) return false;
    this.intent = undefined;
    this.emit();
    return true;
  }
  discard(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.creations.delete(id);
    if (this.intent?.id === id) this.intent = undefined;
    if (id) this.docs.delete(id);
    else this.docs.set("", draft());
    this.emit();
  }
  private async submit(input: StudioWriteInput): Promise<Result> {
    if (input.change.type === "save" && !validGraph(input.change.graph))
      return { status: "invalid" };
    return (await this.port.write(input)) ?? { status: "failed" };
  }
  async refresh(id?: string | null, discard = false): Promise<void> {
    this.requested = id;
    const before = this.items;
    const request = ++this.refreshId;
    const items: StudioSummary[] = [];
    for (;;) {
      const page = await this.port.list(items.at(-1)?.id);
      if (request !== this.refreshId || this.disposed) return;
      if (!page) {
        this.error = true;
        this.emit();
        return;
      }
      items.push(...page);
      if (page.length < 100) break;
    }
    // A completed write may have overtaken a page of older summaries.
    if (before !== this.items) return this.refresh(id, discard);
    this.items = items.sort((a, b) => b.updatedAt - a.updatedAt);
    this.error = false;
    if (id) {
      const local = this.docs.get(id);
      const remote = items.find((s) => s.id === id);
      if (!discard && local && dirty(local)) {
        if (!local.busy && !local.retry && local.summary?.revision !== remote?.revision)
          this.docs.set(id, { ...local, issue: "conflict" });
      } else if (!remote || remote.archived) {
        this.docs.delete(id);
      } else if (discard || local?.summary?.revision !== remote.revision) {
        const doc = await this.port.get(id);
        if (request !== this.refreshId || this.disposed) return;
        if (this.docs.get(id) !== local) {
          this.emit();
          return;
        }
        if (doc === undefined) this.error = true;
        else if (!doc || doc.archived) this.docs.delete(id);
        else {
          this.docs.set(id, draft({ ...emptyHistory, present: doc.graph }, doc));
        }
      }
    }
    this.emit();
  }
  edit(id: string, history: History) {
    const d = this.docs.get(id);
    if (!d || this.disposed) return;
    const next =
      d.issue === "invalid" || d.issue === "unavailable"
        ? { ...draft(history, d.summary), base: d.base }
        : { ...d, history };
    this.docs.set(id, next);
    if (id && !next.issue && !next.busy) {
      clearTimeout(this.timers.get(id));
      this.timers.set(
        id,
        setTimeout(() => void this.flush(id), 650),
      );
    }
    this.emit();
  }
  async flush(id: string): Promise<void> {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const d = this.docs.get(id);
    if (!d?.summary || d.busy || d.issue || !dirty(d) || this.disposed) return;
    await this.save(id, d.summary.name);
  }
  async retry(id: string) {
    const d = this.docs.get(id);
    if (!d?.summary || d.issue === "conflict") return;
    if (d.retry) await this.save(id, d.retry.name, d.retry);
    else if (d.issue) {
      this.docs.set(id, { ...draft(d.history, d.summary), base: d.base });
      await this.save(id, d.summary.name);
    }
  }
  async save(id: string, name: string, retry?: StudioWriteInput): Promise<Result> {
    const d = this.docs.get(id);
    if (!d?.summary || d.busy || (d.issue && !retry) || this.disposed)
      return { status: "unavailable" };
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    // Declare the saved format too, so removing a setting isn't mistaken for an older client.
    const [saved, format] = [studioFormat(d.base), studioFormat(d.history.present)];
    const input = retry ?? {
      projectId: this.projectId,
      id,
      name: name.trim(),
      revision: d.summary.revision,
      change: { type: "save", format: saved > format ? saved : format, graph: d.history.present },
    };
    this.docs.set(id, { ...d, busy: true });
    this.emit();
    const result = await this.submit(input);
    const current = this.docs.get(id);
    if (this.disposed || !current || input.change.type !== "save") return result;
    const { history } = current;
    if (result.status === "saved") {
      this.commit(result.summary);
      this.docs.set(id, { history, summary: result.summary, base: input.change.graph });
    } else if (result.status === "nameTaken") {
      this.docs.set(id, { ...draft(history, d.summary), base: d.base });
    } else {
      this.docs.set(id, {
        ...d,
        history,
        busy: false,
        issue: result.status,
        ...(result.status === "failed" ? { retry: input } : {}),
      });
    }
    this.emit();
    if (result.status === "saved" || result.status === "nameTaken") await this.flush(id);
    if (result.status === "conflict" && this.requested === id) await this.refresh(id);
    return result;
  }
  async create(source: string, name: string): Promise<Result> {
    const original = this.docs.get(source);
    if (!original || this.saving.has(source) || this.disposed) return { status: "unavailable" };
    // Keep the entire request across an uncertain response, including its original ID.
    const input = this.creations.get(source) ?? {
      projectId: this.projectId,
      id: randomUUID(),
      revision: 0,
      name: name.trim(),
      change: {
        type: "save",
        format: studioFormat(original.history.present),
        graph: original.history.present,
      },
    };
    this.creations.set(source, input);
    this.saving.add(source);
    const result = await this.submit(input);
    this.saving.delete(source);
    if (this.disposed) return result;
    if (result.status !== "failed") this.creations.delete(source);
    if (result.status === "saved" && input.change.type === "save") {
      const { summary } = result;
      this.commit(summary);
      const history = source
        ? {
            ...emptyHistory,
            present: original.issue === "conflict" ? original.history.present : input.change.graph,
          }
        : this.docs.get("")!.history;
      this.docs.set(summary.id, { history, base: input.change.graph, summary });
      if (!source || original.issue === "conflict") this.discard(source);
      else this.emit();
      await this.flush(summary.id);
    } else {
      this.emit();
    }
    return result;
  }
  async archive(item: StudioSummary, name = item.name): Promise<Result> {
    const { id, revision, archived } = item;
    const d = this.docs.get(id);
    if (this.saving.has(id) || (d && dirty(d)) || this.disposed) return { status: "unavailable" };
    if (d) this.docs.set(id, { ...d, busy: true });
    this.saving.add(id);
    this.emit();
    const result = (await this.port.write({
      projectId: this.projectId,
      id,
      name: name.trim(),
      revision,
      change: { type: archived ? "restore" : "archive" },
    })) ?? { status: "failed" as const };
    this.saving.delete(id);
    if (this.disposed) return result;
    if (result.status === "saved") {
      this.commit(result.summary);
      this.docs.delete(id);
    } else if (d) this.docs.set(id, d);
    this.emit();
    return result;
  }
}
