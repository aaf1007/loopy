import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as Stream from "effect/Stream";
import { act, useLayoutEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { MobileHomeTools } from "../MobileHomeTools";
import { BriefResults } from "./BriefResults";
import { MobileBriefSheet } from "./MobileBriefSheet";
import { replyState } from "./replyState";
import { type BriefRequest, useBrief } from "./useBrief";

const host = vi.hoisted(() => ({
  botsBriefApps: vi.fn(),
  botsBriefDraft: vi.fn(),
  botsBrief: vi.fn(),
}));
vi.mock("../../../lib/appState", () => ({
  isAppActive: () => true,
  useAppActive: () => useAtomValue(active),
}));
vi.mock("../../../state/server", () => ({
  serverEnvironment: {
    ...host,
    privateFixAction: { permissionAtom: () => allowed },
    botsBriefAccess: () => access,
  },
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => command,
}));
type ButtonProps = { onPress: () => void; disabled?: boolean; label: string };
function Slot({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
vi.mock("react-native", () => ({
  Modal: Slot,
  Keyboard: { dismiss: vi.fn() },
  ScrollView: Slot,
  View: Slot,
  Pressable: ({ onPress, children }: { onPress: () => void; children: ReactNode }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: "div", SafeAreaView: "div" }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: Slot,
  AppTextInput: ({
    value,
    onChangeText,
  }: {
    value: string;
    onChangeText: (text: string) => void;
  }) => <textarea value={value} onInput={(event) => onChangeText(event.currentTarget.value)} />,
}));
vi.mock("../../../components/ui/SheetHeader", () => ({
  SheetCloseButton: ({ onClose }: { onClose: () => void }) => (
    <button type="button" onClick={onClose}>
      Close
    </button>
  ),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, onPress, disabled }: ButtonProps) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../../components/ui/SelectionRow", () => ({
  SelectionRow: ({ title, onPress }: { title: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock("../../../state/entities", () => ({
  useProjects: () => [],
  useEnvironmentServerConfig: () => ({ environment: { capabilities: { botBrief: true } } }),
}));
const reconnect = vi.hoisted(() => vi.fn());
vi.mock("../../connection/useRetryEnvironment", () => ({ useRetryEnvironment: () => reconnect }));
vi.mock("../../threads/useOpenLinkedThread", () => ({ useOpenLinkedThread: () => vi.fn() }));
vi.mock("../useMobileBotAccess", () => ({
  useMobileBotAccess: () => ({ bot: useAtomValue(allowed) ? bot : null }),
}));

vi.mock("../../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({
    presentation: {
      entry: { enabled: true, target: { label: "host" } },
      connection: { phase: useAtomValue(connection) },
      serverConfig: {
        environment: { capabilities: { botBrief: true, briefApps: true, botAppAccess: true } },
      },
    },
  }),
}));
vi.mock("../../threads/MobileBots", () => ({
  MobileBotAvatar: () => null,
  useMobileBots: () => ({ isSuccess: true, isPending: true, data: { bots: [bot] } }),
}));
const connection = Atom.make("connected");
const allowed = Atom.make(true);
const active = Atom.make(true);
for (const command of Object.values(host))
  Object.assign(command, { permissionAtom: () => allowed });
const bot = { id: "bot", revision: 2, enabled: true } as BriefRequest["bot"];

const source = {
  kind: "mail",
  key: "test",
  revision: 1,
  label: "Test",
  sample: true,
  account: "a",
} as const;
const access = Atom.make(
  Stream.concat(
    Stream.make({
      sources: [
        source,
        {
          ...source,
          key: "personal",
          label: "Private Gmail",
          account: "other@example.invalid",
          sample: false,
          botIds: ["someone-else"],
        },
      ],
      version: "a",
      unavailable: false,
    }),
    Stream.never,
  ),
);
const projectId = ProjectId.make("app");
const target = {
  threadId: ThreadId.make("one"),
  projectId,
  reason: "approval",
  updatedAt: "today",
  title: "Task",
} as const;
const brief = {
  version: "a",
  coverage: [{ key: source.key, state: "checked" }],
  drafts: [],
  observedAt: "2026-12-28T12:00:00.000Z",
  entries: [
    {
      source: source.key,
      id: "x",
      revision: 1,
      at: "2026-12-28T12:00:00.000Z",
      title: "Message",
      excerpt: "Original",
    },
  ],
  decisions: [{ kind: "reply", source: source.key, entry: "x", related: [] }],
};
const success = (value: unknown) => ({ _tag: "Success", value });

function setupHost() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host.botsBrief.mockReset().mockResolvedValue(success({ items: [target] }));
  host.botsBriefApps.mockReset().mockResolvedValue(success(brief));
  host.botsBriefDraft.mockReset();
}

function setup() {
  setupHost();
  const onEdit = vi.fn();
  const onOpenThread = vi.fn();
  const request: BriefRequest = {
    bot,
    environmentId: EnvironmentId.make("home"),
    projectIds: [projectId],
    access: { sources: [source], version: "a", unavailable: false },
    sources: [source],
    checkFixes: false,
    edits: [],
    onOpenThread,
    onEdit,
  };
  let current: ReturnType<typeof useBrief>;
  function Panel() {
    const model = useBrief(request);
    useLayoutEffect(() => {
      current = model;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = () => act(() => root.render(<Panel />));
  render();
  return {
    get model() {
      return current;
    },
    request,
    render,
    onEdit,
    onOpenThread,
    hide: () => act(() => root.render(null)),
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("only opens a matching decision, never a stale one or a late response after unmount", async () => {
  using view = setup();
  await act(async () => {
    await view.model.open(target);
  });
  expect(view.onOpenThread).toHaveBeenCalledWith(target.threadId);
  host.botsBrief.mockResolvedValueOnce(success({ items: [{ ...target, updatedAt: "later" }] }));
  await act(async () => {
    await view.model.open(target);
  });
  const late = Promise.withResolvers<unknown>();
  host.botsBrief.mockReturnValueOnce(late.promise);
  const pending = act(() => {
    void view.model.open(target);
  });
  await pending;
  view.hide();
  await act(async () => late.resolve(success({ items: [target] })));
  expect(view.onOpenThread).toHaveBeenCalledTimes(1);
});

it("rechecks with IDs only and retains the edit when desktop saved first", async () => {
  using view = setup();
  await act(async () => {
    await view.model.run();
  });
  const before = replyState(view.model.items[0]!, view.model.context!);
  const edit = before.localEdit("private phone text");
  view.request.edits = [edit];
  view.render();
  host.botsBriefApps.mockResolvedValueOnce(
    success({
      ...brief,
      drafts: [{ ...edit, text: "desktop", version: 5 }],
    }),
  );
  await act(async () => {
    await view.model.onSave(
      view.model.items[0]!,
      before.change("keep", edit.text, null)!,
      before.reviewKey,
    );
  });
  expect(host.botsBriefApps.mock.lastCall?.[0].input).toEqual({
    id: "bot",
    revision: 2,
    timeZone: expect.any(String),
    editing: ["x"],
    sources: [{ key: source.key, revision: 1 }],
  });
  expect(host.botsBriefDraft).not.toHaveBeenCalled();
  expect(view.onEdit).not.toHaveBeenCalled();
  expect(view.model.items[0]).toMatchObject({ edit, saved: { text: "desktop" } });
});

it("shows the host's wall times on a phone with older clock rules", async () => {
  using view = setup();
  // This phone puts the zone at -5 in December. The host's newer rules say -4.
  const timeZone = "America/New_York";
  const resolved = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions");
  using _zone = { [Symbol.dispose]: () => resolved.mockRestore() };
  const zone = (name: string) =>
    resolved.mockReturnValue({ timeZone: name } as Intl.ResolvedDateTimeFormatOptions);
  zone(timeZone);
  const at = "2026-12-29T04:58:00.000Z";
  const midnight = "2026-12-29T04:00:00.000Z";
  const suggested = "2026-12-29T06:00:00.000Z";
  const calendar = { ...source, key: "events", kind: "calendar", label: "Agenda" } as const;
  view.request.sources = [source, calendar];
  view.request.access = { ...view.request.access!, sources: view.request.sources };
  const hostOffsetsMs = Object.fromEntries(
    [at, midnight, suggested].map((time) => [time, -4 * 3_600_000]),
  );
  const work = {
    observedAt: at,
    items: [{ ...target, updatedAt: at }],
    total: 1,
    working: 0,
    unavailable: [],
  };
  const event = { revision: 1, excerpt: "", source: calendar.key, at };
  const meeting = { start: at, end: suggested, alternative: suggested };
  const apps = {
    ...brief,
    observedAt: at,
    coverage: [source, calendar].map(({ key }) => ({ key, state: "checked" })),
    entries: [
      { ...brief.entries[0], at, meeting },
      { ...event, id: "busy", title: "Planning", end: suggested },
      { ...event, id: "off", title: "Closed", at: midnight, allDay: true },
    ],
    decisions: [
      {
        kind: "request",
        source: source.key,
        entry: "x",
        related: [{ source: calendar.key, entry: "busy" }],
        suggested,
      },
      { kind: "meeting", source: calendar.key, entry: "off", related: [] },
    ],
  };
  host.botsBrief.mockResolvedValue(success({ ...work, hostOffsetsMs }));
  host.botsBriefApps.mockResolvedValue(success({ ...apps, hostOffsetsMs }));
  view.render();
  const node = document.createElement("div");
  const root = createRoot(node);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const show = async () => {
    await act(async () => {
      await view.model.run();
    });
    act(() => root.render(<BriefResults brief={view.model} projects={[]} onEdit={view.onEdit} />));
    return node.textContent;
  };
  const wall = (iso: string, timeStyle?: "short") =>
    new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle, timeZone: "UTC" });
  const text = await show();
  const time = new Date("2026-12-29T00:58:00Z").toLocaleString(undefined, {
    timeZone: "UTC",
    timeStyle: "short",
  });
  expect(text).toContain(`Checked at ${time} · 0 working`);
  expect(text).toContain(`${wall("2026-12-29")} · ${timeZone}`);
  expect(text).not.toContain(" · Checked");
  expect(text).toContain(wall("2026-12-29") + " · All day");
  expect(text?.split(wall("2026-12-29T00:58:00Z", "short"))).toHaveLength(4);
  act(() => node.querySelectorAll("button")[1]!.click());
  expect(node.querySelector("textarea")?.value).toContain(wall("2026-12-29T02:00:00Z", "short"));

  // Opening a decision rereads projects for the zone still on screen. Saving moves both to the new one.
  const [task] = view.model.projects!.items;
  zone("Asia/Tokyo");
  await act(async () => {
    await view.model.open(task!);
  });
  host.botsBrief.mockResolvedValueOnce({ _tag: "Failure" });
  host.botsBriefApps.mockResolvedValueOnce(
    success({
      ...apps,
      hostOffsetsMs: { ...hostOffsetsMs, [suggested]: 9 * 3_600_000 },
    }),
  );
  const mail = view.model.items[0]!;
  const state = replyState(mail, view.model.context!);
  await act(async () => {
    await view.model.onSave(mail, state.change("keep", "ok", null)!, state.reviewKey);
  });
  const zones = host.botsBrief.mock.calls.map(([{ input }]) => input.timeZone);
  expect(zones).toEqual([timeZone, timeZone, "Asia/Tokyo"]);
  expect(host.botsBriefDraft).not.toHaveBeenCalled();
  expect(view.model.zone).toBe("Asia/Tokyo");
  act(() =>
    root.render(
      <BriefResults
        brief={view.model}
        projects={[{ id: projectId, title: "Shop" }]}
        onEdit={view.onEdit}
      />,
    ),
  );
  expect(node.textContent).toContain("Could not check Shop. Refresh or change sources.");

  // A different zone name alone does not change either time in the reply.
  zone(timeZone);
  await show();
  const sameMail = view.model.items[0]!;
  const same = replyState(sameMail, view.model.context!);
  const keep = same.change("keep", "unchanged time", null)!;
  zone("America/La_Paz");
  host.botsBriefDraft.mockResolvedValueOnce(
    success({
      ...keep.change,
      source: keep.source,
      entry: keep.entry,
      entryRevision: 1,
      version: 1,
      title: "Request",
      review: false,
    }),
  );
  await act(async () => {
    await view.model.onSave(sameMail, keep, same.reviewKey);
  });
  expect(host.botsBriefDraft).toHaveBeenCalledTimes(1);
  expect(view.model.zone).toBe("America/La_Paz");

  zone(timeZone);
  view.request.sources = [];
  view.render();
  expect(await show()).toContain(wall("2026-12-29T00:58:00Z", "short"));
  host.botsBrief.mockResolvedValue(success(work));
  expect(await show()).toContain(wall("2026-12-28T23:58:00Z", "short"));
});

it("serializes saves and keeps unconfirmed edits after losing access mid-write", async () => {
  using view = setup();
  await act(async () => {
    await view.model.run();
  });
  const state = replyState(view.model.items[0]!, view.model.context!);
  view.request.edits = [state.localEdit("unsaved")];
  view.render();
  const write = () =>
    view.model.onSave(
      view.model.items[0]!,
      state.change("keep", "unsaved", null)!,
      state.reviewKey,
    );
  const late = Promise.withResolvers<unknown>();
  host.botsBriefDraft.mockReturnValueOnce(late.promise);
  let pending: Promise<boolean>;
  await act(async () => {
    pending = write();
    await write();
  });
  expect(host.botsBriefDraft).toHaveBeenCalledTimes(1);
  view.hide();
  late.resolve(success({ version: 1, text: "unsaved" }));
  expect(await pending!).toBe(false);
  expect(view.onEdit).not.toHaveBeenCalled();
  view.render();
  expect(view.model.context).toBeNull();
  await act(async () => {
    await view.model.run();
  });
  expect(view.model.items[0]?.edit?.text).toBe("unsaved");
});

it.each([false, true])("recovers a saved reply after sleep (%s)", async (suspended) => {
  setupHost();
  const registry = AtomRegistry.make();
  const container = document.createElement("div");
  const root = createRoot(container);
  using _cleanup = {
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
      vi.unstubAllGlobals();
    },
  };
  const close = vi.fn();
  const click = (label: string) =>
    act(async () => {
      const button = Array.from(container.querySelectorAll("button")).find((item) =>
        item.textContent?.startsWith(label),
      );
      expect(button, label).toBeDefined();
      button!.click();
    });
  await act(async () => {
    root.render(
      <RegistryContext value={registry}>
        <MobileBriefSheet
          environmentId={EnvironmentId.make("home")}
          bot={bot}
          onClose={close}
          onOpenThread={vi.fn()}
        />
      </RegistryContext>,
    );
  });
  expect(container.textContent).toContain("Select a source or project to run the brief.");
  expect(container.textContent).not.toContain("Private Gmail");
  expect(container.textContent).not.toContain("other@example.invalid");
  await click("Test");
  expect(container.textContent).not.toContain("Select a source or project to run the brief.");
  expect(host.botsBriefApps).not.toHaveBeenCalled();
  await click("Run once");
  expect(container.textContent).toContain("Original");
  expect(container.textContent?.indexOf("Message")).toBeLessThan(
    container.textContent!.indexOf("Refresh"),
  );
  await click("Message");
  const editor = () => container.querySelector("textarea");
  act(() => {
    editor()!.value = "edited privately";
    editor()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Close");
  expect(close).not.toHaveBeenCalled();
  await click("Cancel");
  for (const gate of [active, allowed]) {
    act(() => registry.set(gate, false));
    expect(editor()).toBeNull();
    expect(container.textContent).not.toContain("Original");
    act(() => registry.set(gate, true));
    expect(editor()).toBeNull();
    await click("Run once");
    expect(editor()?.value).toBe("edited privately");
  }
  host.botsBriefApps.mockResolvedValueOnce(
    success({
      ...brief,
      coverage: [{ key: source.key, state: "denied" }],
    }),
  );
  await click("Refresh");
  expect(editor()).toBeNull();
  expect(container.textContent).not.toContain("Original");
  expect(container.textContent).toContain("Access denied");
  await click("Refresh");
  expect(editor()?.value).toBe("edited privately");
  const saved = {
    source: { key: source.key, revision: 1 },
    entry: "x",
    entryRevision: 1,
    version: 1,
    text: "edited privately",
  };
  const saving = Promise.withResolvers<unknown>();
  host.botsBriefDraft.mockReturnValueOnce(saving.promise);
  await click("Keep");
  if (suspended) act(() => registry.set(active, false));
  await act(async () => {
    saving.resolve(success(saved));
    await saving.promise;
  });
  if (suspended) {
    expect(editor()).toBeNull();
    act(() => registry.set(active, true));
    expect(editor()).toBeNull();
    host.botsBriefApps.mockResolvedValueOnce(success({ ...brief, drafts: [saved] }));
    await click("Run once");
    expect(container.textContent).not.toContain("changed on another device");
    if (!editor()) await click("Message");
  }
  expect(container.textContent).toContain("Kept reply");
  expect(editor()?.value).toBe(saved.text);
  expect(host.botsBriefDraft.mock.lastCall?.[0].input.change).toEqual({
    type: "keep",
    text: "edited privately",
  });
  host.botsBriefApps.mockResolvedValueOnce(success({ ...brief, drafts: [saved] }));
  host.botsBriefDraft.mockResolvedValueOnce(success(null));
  await click("Discard");
  expect(host.botsBriefDraft).toHaveBeenCalledTimes(1);
  await click("Discard draft");
  expect(host.botsBriefDraft.mock.lastCall?.[0].input).toMatchObject({
    version: 1,
    change: { type: "discard" },
  });
  await click("Close");
  expect(close).toHaveBeenCalledOnce();
});

it.each([null, ThreadId.make("saved")])(
  "keeps the brief open across revoked access until confirmed local discard in Home %s",
  async (threadId) => {
    setupHost();
    const registry = AtomRegistry.make();
    const node = document.createElement("div");
    const root = createRoot(node);
    const press = (label: string) =>
      act(async () => {
        const button = Array.from(node.querySelectorAll("button")).find((item) =>
          item.textContent?.startsWith(label),
        );
        expect(button, label).toBeDefined();
        button!.click();
      });
    try {
      await act(async () =>
        root.render(
          <RegistryContext value={registry}>
            <MobileHomeTools
              selection={{ id: bot.id, home: true }}
              threadId={threadId}
              environmentId={EnvironmentId.make("home")}
            />
          </RegistryContext>,
        ),
      );
      await press("Brief me");
      await press("Test");
      await press("Run once");
      await press("Message");
      const editor = node.querySelector("textarea")!;
      act(() => {
        editor.value = "private";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const reads = host.botsBriefApps.mock.calls.length;
      act(() => registry.set(connection, "reconnecting"));
      expect(node.querySelector("textarea")).toBeNull();
      await press("Reconnect");
      expect(reconnect).toHaveBeenCalledWith("home");
      act(() => registry.set(connection, "connected"));
      expect(host.botsBriefApps.mock.calls).toHaveLength(reads);
      expect(node.textContent).toContain("unsaved replies are hidden");
      await press("Run once");
      expect(node.querySelector("textarea")?.value).toBe("private");
      act(() => registry.set(allowed, false));
      expect(node.querySelector("textarea")).toBeNull();
      expect(node.textContent).not.toContain("Original");
      await press("Close");
      expect(node.textContent).toContain("Discard unsaved replies?");
      await press("Discard");
      expect(node.textContent).not.toContain("Morning brief");
      expect(host.botsBriefDraft).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      registry.dispose();
      vi.unstubAllGlobals();
    }
  },
);

const mailEnvelope = {
  from: "my@example.invalid",
  to: "sam@example.invalid",
  key: source.key,
  version: "v1",
  subject: "Invite help",
  operation: "send" as const,
};
const message = {
  entry: "x",
  source: { key: source.key, revision: 1 },
  entryRevision: 1,
  version: 4,
  review: false,
  title: "Message",
  text: "Thanks for flagging this.",
};
function mailbox(
  state: "unknown" | "confirmed" | "review",
  operation: "send" | "saveDraft" = "send",
) {
  const view = setup();
  const gmail = {
    ...source,
    sample: false,
    account: mailEnvelope.from,
    botIds: [bot.id],
    mail: [{ id: bot.id, send: true, saveDraft: true }],
  };
  view.request.sources = [gmail];
  view.request.projectIds = [];
  view.request.access = {
    sources: [gmail],
    version: "a",
    google: { unavailable: false, version: "v1" },
    unavailable: false,
  };
  const saved = {
    ...message,
    mail: { state, envelope: { ...mailEnvelope, operation }, botRevision: bot.revision },
  };
  const result = {
    ...brief,
    googleVersion: "v1",
    drafts: [saved],
    entries: brief.entries.map((entry) => ({
      ...entry,
      excerpt: "Sam Rivera\nI opened an invite but it went blank.",
    })),
  };
  host.botsBriefApps.mockResolvedValue(success(result));
  view.render();
  const node = document.createElement("div");
  const root = createRoot(node);
  const show = () =>
    act(() => root.render(<BriefResults brief={view.model} projects={[]} onEdit={view.onEdit} />));
  const press = (label: string) =>
    act(async () => {
      const el = Array.from(node.querySelectorAll("button")).find((b) =>
        b.textContent?.startsWith(label),
      );
      expect(el, label).toBeDefined();
      el!.click();
    });
  return {
    view,
    node,
    show,
    press,
    saved,
    result,
    [Symbol.dispose]() {
      act(() => root.unmount());
      view[Symbol.dispose]();
    },
  };
}
it.each([
  ["confirmed", "send", "Email sent."],
  ["confirmed", "saveDraft", "Draft saved in Gmail."],
  ["unknown", "send", "No confirmation. Check Gmail before trying again."],
] as const)("keeps the %s %s receipt out of the private editor", async (state, op, label) => {
  using screen = mailbox(state, op);
  const { view, show, press, node } = screen;
  await act(async () => {
    await view.model.run();
  });
  show();
  expect(node.textContent).toContain(label);
  const preview = node.querySelector("button")?.textContent;
  expect(preview).toContain("Message");
  expect(preview).toContain("I opened an invite but it went blank.");
  expect(preview).not.toContain(message.text);
  await press("Sam Rivera");
  for (const value of [mailEnvelope.from, mailEnvelope.to, mailEnvelope.subject, message.text])
    expect(node.textContent).toContain(value);
  expect(node.textContent).not.toContain("Nothing is sent");
  expect(node.querySelector("textarea")).toBeNull();
  const policy = replyState(view.model.items[0]!, view.model.context!);
  for (const type of ["keep", "discard"] as const)
    expect(policy.change(type, "Unreviewed", policy.reviewKey)).toBeNull();
  expect(host.botsBriefDraft).not.toHaveBeenCalled();
});

it.each([
  ["send", "Send email", "Email sent."],
  ["saveDraft", "Save in Gmail", "Draft saved in Gmail."],
] as const)(
  "confirms one exact %s reviewed on another device",
  async (operation, action, status) => {
    using screen = mailbox("review", operation);
    const { view, node, show, press, saved } = screen;
    view.request.canReviewMail = true;
    view.render();
    await act(async () => {
      await view.model.run();
    });
    show();
    await press("Sam Rivera");
    expect(node.textContent?.split(message.text)).toHaveLength(2);
    expect(node.querySelector("textarea")).toBeNull();
    expect(host.botsBriefDraft).not.toHaveBeenCalled();
    host.botsBriefDraft.mockResolvedValueOnce(
      success({ ...saved, mail: { ...saved.mail, state: "confirmed" } }),
    );
    await press(action);
    expect(host.botsBriefDraft).toHaveBeenCalledTimes(1);
    expect(host.botsBriefDraft).toHaveBeenCalledWith(
      {
        environmentId: "home",
        input: {
          id: bot.id,
          revision: bot.revision,
          source: message.source,
          version: message.version,
          entry: message.entry,
          entryRevision: message.entryRevision,
          change: { type: "confirmMail", text: message.text, envelope: saved.mail.envelope },
        },
      },
      expect.anything(),
    );
    show();
    expect(node.textContent).toContain(status);
    expect(node.textContent).not.toContain(action);
    expect(view.model.notice).toBe("");
  },
);

it("rechecks an approval after a second device acts on it", async () => {
  using screen = mailbox("review");
  const { view, show, press, saved, result, node } = screen;
  view.request.canReviewMail = true;
  view.render();
  await act(async () => {
    await view.model.run();
  });
  show();
  await press("Sam Rivera");
  host.botsBriefApps.mockResolvedValueOnce(
    success({ ...result, drafts: [{ ...saved, mail: { ...saved.mail, state: "unknown" } }] }),
  );
  await press("Send email");
  show();
  expect(node.textContent).toContain("No confirmation.");
  expect(node.textContent).not.toContain("Send email");
  expect(host.botsBriefDraft).not.toHaveBeenCalled();
});

it("preserves edit and decline when a host cannot approve mail", async () => {
  using screen = mailbox("review");
  const { view, show, press, node } = screen;
  await act(async () => {
    await view.model.run();
  });
  show();
  await press("Sam Rivera");
  expect(node.textContent).not.toContain("Send email");
  await press("Edit");
  expect(view.onEdit).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ text: message.text, version: message.version }),
  );
  await press("Don’t send");
  expect(host.botsBriefDraft).not.toHaveBeenCalled();
  host.botsBriefDraft.mockResolvedValueOnce(success(null));
  await press("Discard draft");
  expect(host.botsBriefDraft).toHaveBeenCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({ version: message.version, change: { type: "discard" } }),
    }),
    expect.anything(),
  );
});

it.each(["confirmed", "unknown"] as const)(
  "clears just the selected %s receipt after confirmation",
  async (state) => {
    using screen = mailbox(state);
    const { view, show, press } = screen;
    view.request.canReviewMail = true;
    view.render();
    await act(async () => {
      await view.model.run();
    });
    show();
    await press("Sam Rivera");
    await press("Dismiss");
    await press("Cancel");
    expect(host.botsBriefDraft).not.toHaveBeenCalled();
    host.botsBriefDraft.mockResolvedValueOnce(success(null));
    await press("Dismiss");
    await press(state === "unknown" ? "I checked Gmail" : "Remove");
    expect(host.botsBriefDraft).toHaveBeenCalledTimes(1);
    expect(host.botsBriefDraft).toHaveBeenCalledWith(
      {
        environmentId: "home",
        input: {
          id: bot.id,
          revision: bot.revision,
          source: message.source,
          version: message.version,
          entry: message.entry,
          entryRevision: message.entryRevision,
          change: { type: "dismissMail", state },
        },
      },
      expect.anything(),
    );
    expect(view.model.items[0]?.saved).toBeUndefined();
  },
);

it("reviews a scheduled brief in the host zone and submits only its pinned references on demand", async () => {
  using view = setup();
  const account = {
    ...source,
    sample: false,
    readGrant: "read-one",
    account: "private@test.invalid",
  };
  view.request.hostZone = "Pacific/Kiritimati";
  view.request.sources = [account];
  view.request.access = {
    sources: [account],
    version: "a",
    unavailable: false,
    google: { version: "one", unavailable: false },
  };
  view.render();
  expect(host.botsBriefApps).not.toHaveBeenCalled();
  await act(async () => {
    await view.model.run();
  });
  expect(host.botsBriefApps.mock.lastCall?.[0].input).toEqual({
    id: bot.id,
    revision: bot.revision,
    timeZone: view.request.hostZone,
    editing: [],
    sources: [{ key: account.key, revision: 1, readGrant: "read-one" }],
  });
  expect(host.botsBrief.mock.lastCall?.[0].input).toMatchObject({
    timeZone: view.request.hostZone,
    projectIds: [projectId],
  });
  expect(view.model.zone).toBe(view.request.hostZone);
  expect(host.botsBriefDraft).not.toHaveBeenCalled();
});
