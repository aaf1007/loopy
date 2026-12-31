import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const fixture = vi.hoisted(() => ({
  home: true,
  project: true,
  permitted: true,
  query: { data: undefined as unknown, error: null as string | null },
}));

type Children = { children?: ReactNode };
vi.mock("react-native", () => ({
  Image: () => null,
  Pressable: ({ children }: Children) => <button type="button">{children}</button>,
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("react-native-svg", () => ({
  default: ({ children }: Children) => <svg>{children}</svg>,
  Path: ({ fill, d }: { fill?: string; d: string }) => <path fill={fill} d={d} />,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children, actions }: Children & { actions: { id: string }[] }) => (
    <div data-menu data-items={actions.map((item) => item.id).join(",")}>
      {children}
    </div>
  ),
}));
vi.mock("../../state/entities", () => ({
  useServerConfigs: () => new Map([["host", { environment: { capabilities: { bots: true } } }]]),
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => fixture.query }));
vi.mock("../../state/server", () => ({ serverEnvironment: { botsSubscribe: () => null } }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => fixture.permitted }));
vi.mock("../../state/use-composer-drafts", () => ({
  updateComposerDraftSettings: vi.fn(),
  useComposerDraftSettings: () => ({ bot: { id: "loopy", home: fixture.home } }),
}));

import { MobileBotChoice, useMobileChatBot } from "./MobileBots";

const bot = { id: "loopy", name: "Loopy", avatar: "cat.png", enabled: true, toolCount: 0 };
const loaded = (overrides = {}) => ({ data: { bots: [{ ...bot, ...overrides }] }, error: null });
const loading = { data: undefined, error: null };

function render(state: Partial<typeof fixture>, driver = "codex") {
  Object.assign(fixture, { home: true, project: true, permitted: true, query: loaded() }, state);
  return renderToStaticMarkup(
    <MobileBotChoice
      environmentId={EnvironmentId.make("host")}
      projectId={fixture.project ? ProjectId.make("cue") : null}
      draftKey="draft"
      driver={driver}
      disabled={false}
    />,
  );
}

it.each([
  ["a ready bot", {}, "codex", ""],
  ["a loading directory", { query: loading }, "codex", ""],
  ["lost access", { permitted: false }, "codex", "Bot unavailable"],
  ["a failed directory", { query: { ...loading, error: "Offline" } }, "codex", "Bot unavailable"],
  ["a deleted bot", { query: { data: { bots: [] }, error: null } }, "codex", "Bot unavailable"],
  ["a disabled bot", { query: loaded({ enabled: false }) }, "codex", "This bot is disabled."],
  ["new connectors", { query: loaded({ needsReview: true }) }, "codex", "Review connector access"],
  ["no tool support", { query: loaded({ toolCount: 1 }) }, "cursor", "Choose Codex or Claude Code"],
])("shows a Home's bot above the composer only to warn: %s", (_, state, driver, warning) => {
  const markup = render(state, driver);
  if (warning) expect(markup).toContain(warning);
  else expect(markup).toBe("");
  expect(markup).not.toContain("data-menu");
});

it("uses the same custom character as the desktop chat", () => {
  const query = loaded({ avatar: "Sunny", character: { face: "Comet", color: "#f55d69" } });
  const markup = render({ home: false, query });
  expect(markup).toContain('fill="#f55d69"');
  expect(markup).not.toContain('fill="#99a9bf"');
});

it("keeps the picker for a bot outside its Home", () => {
  const markup = render({ home: false });
  expect(markup).toContain("data-menu");
  expect(markup).toContain("Loopy");
});

it.each([
  [undefined, undefined, "Scout"],
  ["bolt", "bolt", "Scout"],
  ["bolt", "loopy", ""],
  ["bolt", undefined, ""],
  [undefined, "loopy", ""],
] as const)(
  "resolves a chat avatar only for the same private lead (%s, %s)",
  (owner, assigned, expected) => {
    const scout = { ...bot, id: "scout", name: "Scout" };
    fixture.permitted = true;
    fixture.query = {
      data: owner
        ? {
            bots: [{ ...bot, id: owner }],
            teammates: [{ ...scout, membership: { leadId: owner, role: "review" } }],
          }
        : { bots: [scout] },
      error: null,
    };
    function Name() {
      const selected = useMobileChatBot(EnvironmentId.make("host"), {
        id: "scout",
        home: false,
        ...(assigned && { leadId: assigned }),
      });
      return selected?.name ?? null;
    }
    expect(renderToStaticMarkup(<Name />)).toBe(expected);
  },
);

it.each([true, false])("shows only eligible project choices, real project %s", (project) => {
  const query = {
    data: {
      bots: [
        { ...bot, kind: "bot" },
        { ...bot, id: "bolt", kind: "coding" },
      ],
    },
    error: null,
  };
  const markup = render({ home: false, query, project });
  expect(markup).toContain(project ? 'data-items="none,bolt"' : 'data-items="none"');
  expect(markup).toContain("Bot unavailable");
  expect(render({ home: true, query, project })).toBe("");
});
