import type { AppItem } from "./briefSources";
import { replyState, type ReplyContext } from "./replyState";
import { expect, it } from "vite-plus/test";

const at = "2026-12-28T10:00:00.000Z";
const item: AppItem = {
  source: { key: "mail", kind: "mail", account: "a", label: "Inbox", sample: true, revision: 1 },
  entry: { source: "mail", revision: 1, id: "a", at, title: "Request", excerpt: "" },
  id: "a",
  related: [],
};
const context: ReplyContext = {
  bot: { id: "bot", revision: 1 },
  apps: { entries: [], drafts: [], decisions: [], coverage: [], version: "1", observedAt: at },
  sources: [item.source],
  zone: "UTC",
  fixes: [],
};
const saved = {
  entry: "a",
  entryRevision: 1,
  source: { key: "mail", revision: 1 },
  version: 2,
  title: "Request",
  text: "desktop",
  review: false,
};

it("keeps the original version while typing through a conflict, including remote deletion", () => {
  const edit = replyState(item, context).localEdit("phone");
  const conflict = replyState({ ...item, saved, edit }, context);
  expect(conflict.conflict).toBe(true);
  expect(conflict.localEdit("more").version).toBe(0);
  expect(conflict.change("discard", "", null)).toBeNull();
  expect(conflict.change("keep", edit.text, conflict.reviewKey)).toBeNull();
  const rebased = { ...edit, version: conflict.version };
  const resolved = replyState({ ...item, saved, edit: rebased }, context);
  expect(resolved.change("keep", edit.text, null)).toMatchObject({
    source: saved.source,
    entry: saved.entry,
    version: 2,
    change: { type: "keep", text: "phone" },
  });
  expect(replyState({ ...item, edit: rebased }, context).conflict).toBe(true);
});

it("requires new review after incoming mail or lost proof and won't recreate a missing message", () => {
  const edit = replyState({ ...item, saved }, context).localEdit("phone");
  const changed = replyState(
    { ...item, edit, saved, entry: { ...item.entry!, revision: 2 } },
    context,
  );
  expect(changed.change("keep", edit.text, null)).toBeNull();
  expect(changed.change("keep", edit.text, changed.reviewKey)?.entryRevision).toBe(2);
  const stale = replyState({ ...item, saved: { ...saved, checkoutChecked: true } }, context);
  expect(stale.change("keep", edit.text, changed.reviewKey)).toBeNull();
  expect(stale.change("keep", edit.text, stale.reviewKey)?.change).toEqual({
    type: "keep",
    text: "phone",
  });
  const missing = replyState({ ...item, entry: undefined, saved, edit }, context);
  expect(missing.change("keep", edit.text, missing.reviewKey)).toBeNull();
  expect(missing.change("discard", "", null)?.change).toEqual({ type: "discard" });
});

it("drops proposed times when coverage lapses and rechecks earlier assumptions", () => {
  const calendar = { ...item.source, key: "cal", kind: "calendar" as const };
  const request: AppItem = {
    ...item,
    entry: { ...item.entry!, meeting: { start: at, end: at, alternative: at } },
    related: [{ source: calendar, entry: { ...item.entry!, end: at, source: "cal" } }],
    decision: { source: "mail", entry: "a", kind: "request", suggested: at, related: [] },
  };
  const checked: ReplyContext = {
    ...context,
    sources: [item.source, calendar],
    apps: {
      ...context.apps,
      coverage: [{ key: "cal", since: at, state: "checked", lastSuccess: at }],
    },
  };
  const initial = replyState(request, checked);
  expect(initial.suggested).toBe(at);
  const edit = initial.localEdit("meet at ten");
  const host = (hour: number): ReplyContext => ({
    ...checked,
    apps: { ...checked.apps, hostOffsetsMs: { [at]: hour * 3_600_000 } },
  });
  const accepted = replyState(request, host(-7));
  const kept = { ...request, edit: accepted.localEdit("meet at three") };
  expect(replyState(kept, host(-7)).needsReview).toBe(false);
  // The same instant now reads an hour earlier on the host.
  const moved = replyState(kept, host(-8));
  expect(moved.scheduleChanged).toBe(true);
  expect(moved.change("keep", "meet at three", accepted.reviewKey)).toBeNull();
  const partial = replyState({ ...request, edit }, context);
  expect(partial.suggested).toBeUndefined();
  expect(partial.change("keep", edit.text, initial.reviewKey)).toBeNull();
  expect(partial.localEdit("new").calendarContext).toBe(edit.calendarContext);
});

it("invalidates an edited reply when its worker, tested revision or before/after evidence changes", () => {
  const proof = {
    baseline: { id: "before", jobId: "job", baseSha: "base", worktreeId: "tree" },
    after: {
      id: "after",
      jobId: "job",
      baselineId: "before",
      baseSha: "base",
      worktreeId: "tree",
      revision: "tested",
      failed: 0,
      passed: 3,
    },
  };
  const job = {
    origin: { kind: "home", ...context.bot },
    assignment: { source: item.source, entry: item.id, entryRevision: 1 },
    jobId: "job",
    runId: "run",
    threadId: "thread",
    revision: 1,
    baseSha: "base",
    phase: "verified",
    baselineId: "before",
    afterId: "after",
    lastCheck: { revision: "tested" },
  };
  const state = (row: AppItem, result: object, bot = context.bot) =>
    replyState(row, { ...context, bot, fixes: [result as ReplyContext["fixes"][number]] });
  const original = state(item, { job, proof });
  for (const [revision, workRevision, available] of [
    [3, 1, true],
    [3, 2, false],
    [3, undefined, false],
  ] as const) {
    const updated = state(
      item,
      { job, proof },
      {
        id: context.bot.id,
        revision,
        ...(workRevision ? { workRevision } : {}),
      },
    );
    expect(updated.localEdit("Checked").evidence !== null).toBe(available);
  }
  const edit = original.localEdit("Three checks passed.");
  expect(original.change("keep", edit.text, null)?.change).toMatchObject({ checkoutChecked: true });
  for (const result of [
    { job, proof: null },
    { job: { ...job, runId: null }, proof },
    { job: { ...job, lastCheck: { revision: "other" } }, proof },
    { job, proof: { ...proof, after: { ...proof.after, worktreeId: "other" } } },
    { job, proof: { ...proof, after: { ...proof.after, passed: 0 } } },
  ]) {
    const next = state({ ...item, edit }, result);
    expect(next.change("keep", edit.text, next.reviewKey)?.change).toEqual({
      type: "keep",
      text: edit.text,
    });
    expect(next.change("keep", edit.text, original.reviewKey)).toBeNull();
  }
});
