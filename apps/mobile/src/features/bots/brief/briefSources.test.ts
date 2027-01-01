import type { BriefAccess, BriefAppsResult, BriefSource } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  appItems,
  currentSources,
  editingIds,
  sameSource,
  toggleSource,
  type ReplyEdit,
  withGrant,
  reviewedSources,
} from "./briefSources";

const mail: BriefSource = {
  kind: "mail",
  account: "a",
  label: "Inbox",
  sample: false,
  key: "mail",
  revision: 1,
};
const calendar: BriefSource = { ...mail, kind: "calendar", key: "calendar" };
const access: BriefAccess = {
  sources: [mail, calendar],
  unavailable: false,
  version: "1",
  google: { version: "a", unavailable: false },
};
const edit: ReplyEdit = {
  source: mail,
  entry: "1",
  version: 0,
  entryRevision: 1,
  text: "my edit",
  evidence: null,
  calendarContext: undefined,
};
const at = "2026-12-28T10:00:00.000Z";
const result: BriefAppsResult = {
  observedAt: at,
  version: "1",
  googleVersion: "a",
  coverage: access.sources.map(({ key }) => ({
    key,
    state: "checked",
    since: at,
    lastSuccess: at,
  })),
  drafts: [],
  entries: access.sources.map(({ key }) => ({
    id: "1",
    source: key,
    revision: 2,
    title: key,
    excerpt: key,
    at,
  })),
  decisions: [
    {
      kind: "request",
      source: mail.key,
      entry: "1",
      related: [{ source: calendar.key, entry: "1" }],
    },
  ],
};

describe("brief sources", () => {
  it("hides cached results and edits when the host reports lost access without a grant change", () => {
    const changed = {
      ...access,
      google: { ...access.google!, checks: [{ key: mail.key, denied: true }] },
    };
    expect(appItems(result, changed, access.sources, [edit])).toBeNull();
    expect(currentSources(changed, access.sources)).toBe(true);
    expect(
      appItems(
        {
          ...result,
          coverage: [{ key: mail.key, state: "denied", since: at, lastSuccess: null }],
          entries: [],
          decisions: [],
        },
        changed,
        [mail],
        [edit],
      ),
    ).toEqual([]);
    expect(appItems(result, access, access.sources, [edit])?.[0]?.edit).toBe(edit);
  });

  it("keeps one source of each kind and separates samples", () => {
    expect(toggleSource(access.sources, mail)).toEqual([calendar]);
    const replacement = { ...mail, key: "other" };
    expect(toggleSource(access.sources, replacement)).toEqual([calendar, replacement]);
    const sample = { ...mail, sample: true };
    expect(toggleSource(access.sources, sample)).toEqual([sample]);
  });

  it.each([
    { account: "b" },
    { revision: 2 },
    { key: "other" },
    { sample: true },
    { label: "Work" },
  ])("withholds the edit and entry ID after a source change %o", (change) => {
    const replacement = { ...mail, ...change };
    const next = { ...access, sources: [replacement] };
    expect(sameSource(mail, replacement)).toBe(false);
    expect(editingIds([edit], next.sources)).toEqual([]);
    expect(appItems(result, next, [mail], [edit])).toBeNull();
    expect(appItems(result, next, [replacement], [edit])?.some((item) => item.edit)).toBeFalsy();
  });

  it("rejects superseded reads and hides replies when mailbox verification fails", () => {
    expect(appItems({ ...result, googleVersion: "b" }, access, [mail], [edit])).toBeNull();
    expect(appItems({ ...result, version: "2" }, access, [mail], [edit])).toBeNull();
    const denied = {
      ...result,
      coverage: result.coverage.map((c) => ({ ...c, state: "denied" as const })),
    };
    expect(appItems(denied, access, access.sources, [edit])).toEqual([]);
  });

  it("resolves overlapping IDs by source and recovers only unsaved text when the message disappears", () => {
    const [item] = appItems(result, access, access.sources, [edit])!;
    expect(item?.entry?.revision).toBe(2);
    expect(item?.related[0]?.entry.title).toBe("calendar");
    expect(item?.edit).toBe(edit);
    const missing = { ...result, entries: [] };
    expect(appItems(missing, access, [mail], [edit])).toEqual([
      { source: mail, id: "1", edit, entry: undefined, related: [] },
    ]);
  });
});

it("keeps a weekday selection and private edits on the original bot grant", () => {
  const granted = (version: string) =>
    withGrant(
      {
        ...mail,
        readGrants: [
          { id: "other", version: "else" },
          { id: "loopy", version },
        ],
      },
      "loopy",
    );
  const old = granted("one");
  const fresh = granted("two");
  const plan = {
    id: "loopy",
    revision: 1,
    version: "routine",
    sources: [{ key: mail.key, revision: 1, kind: "mail", grant: "one" }],
    projectIds: [],
    hour: 8,
    timeZone: "UTC",
    state: "active",
    nextAt: at,
  } as const;
  expect(reviewedSources(plan, [old])).toEqual([old]);
  expect(reviewedSources(plan, [fresh])).toBeNull();
  expect(reviewedSources(plan, [{ ...old, sample: true }])).toBeNull();
  expect(currentSources({ ...access, sources: [fresh] }, [old])).toBe(false);
  expect(editingIds([{ ...edit, source: old }], [fresh])).toEqual([]);
  expect(toggleSource([old], fresh)).toEqual([fresh]);
});
