import { EnvironmentId, ThreadId, type FixOrigin } from "@t3tools/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import type { MobileRepairCardProps } from "./proof/MobileRepairCard";
import { useMobileJobPosts } from "./useMobileJobPosts";

const test = vi.hoisted(() => ({
  directory: vi.fn(),
  dismiss: vi.fn(),
  feed: vi.fn(),
  lead: vi.fn(),
  get: vi.fn(),
  dispatch: vi.fn(),
  open: vi.fn(),
  home: vi.fn(),
  alert: vi.fn(),
  getState: vi.fn(),
}));
vi.mock("react-native", () => ({ View: "div", Keyboard: { dismiss: test.dismiss } }));
vi.mock("gt-react-native", () => ({ useGT: () => (s: string) => s }));
vi.mock("@react-navigation/native", () => ({
  StackActions: { pop: () => ({ type: "POP" }) },
  useNavigation: () => test,
  useIsFocused: () => true,
}));
vi.mock("../../components/ui/Button", () => ({ Button: "button" }));
vi.mock("../../components/ui/AppText", () => ({ AppText: "span" }));
vi.mock("../../components/ui/Dialog", () => ({ alert: test.alert }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: test }));
vi.mock("../../state/use-composer-drafts", () => ({ newTaskComposerDraftsAtom: {} }));
vi.mock("../home/BotHomes", () => ({ useOpenMobileHome: () => test.home }));
vi.mock("../threads/MobileBots", () => ({ useMobileBots: test.directory }));
vi.mock("../threads/useOpenLinkedThread", () => ({ useOpenLinkedThread: () => test.open }));
vi.mock("./brief/MobileRoutine", () => ({ MobileRoutine: () => "Routine" }));
vi.mock("./brief/MobileWeekdayPost", () => ({
  MobileWeekdayPost: ({ onReview }: { onReview: () => void }) => (
    <button onClick={onReview}>Review sources</button>
  ),
}));
vi.mock("./brief/MobileBriefSheet", () => ({
  MobileBriefSheet: ({ weekday }: { weekday: { version: string } }) => weekday.version,
}));
vi.mock("./MobileTeamPost", () => ({ MobileTeamPost: () => "Team result" }));
vi.mock("./MobileDailyCheck", () => ({ DailyControl: () => null, DailyReport: () => null }));
vi.mock("./MobileMorningPlan", () => ({ MorningControl: () => "Morning plan" }));
vi.mock("./MobileLead", () => ({ useMobileLead: test.lead }));
vi.mock("./useMobileJobFeed", () => ({ useMobileJobFeed: test.feed }));
vi.mock("./proof/MobileProofCard", () => ({ MobileProofCard: () => null }));
vi.mock("./proof/MobileRepairCard", () => ({
  MobileRepairCard: ({ onReturn, homeName }: MobileRepairCardProps) => (
    <button onClick={onReturn}>{homeName ?? "Return"}</button>
  ),
}));

const environmentId = EnvironmentId.make("host");
const threadId = ThreadId.make("repair-one");
const origin: FixOrigin = { kind: "home", id: "bot", revision: 3 };
const project = { environmentId, projectId: "scratch" };
function Worker() {
  const jobs = useMobileJobPosts({
    environmentId,
    thread: { environmentId, id: threadId } as NonNullable<
      Parameters<typeof useMobileJobPosts>[0]["thread"]
    >,
    enabled: true,
    home: undefined,
  });
  return [jobs.daily, jobs.posts?.map((post) => post.content)];
}

it("returns to the exact previous draft or saved Home without opening a similarly named bot", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const bot = { ...origin, name: "Loopy", homeThreadId: null };
  const pick = (
    owner: FixOrigin,
    current: Omit<typeof bot, "homeThreadId"> & { homeThreadId: string | null },
  ) => {
    test.feed.mockReturnValue({
      team: [],
      items: [{ job: { id: "one", threadId, origin: owner, phase: "launched" } }],
      results: [],
    });
    test.directory.mockReturnValue({
      isSuccess: true,
      data: { bots: [{ ...bot, id: "different" }, current] },
    });
    act(() => root.render(<Worker />));
    act(() => node.querySelector("button")!.click());
  };
  try {
    test.getState.mockReturnValue({
      index: 1,
      routes: [
        { name: "Thread", params: { draft: { ...project, draftId: "draft" } } },
        { name: "Thread" },
      ],
    });
    test.get.mockReturnValue({ draft: { project, bot: { home: true, id: "bot" } } });
    pick(origin, bot);
    expect(node.textContent).toBe("Loopy");
    expect(test.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "POP" });
    expect(test.home).not.toHaveBeenCalled();
    test.get.mockReturnValue({
      draft: {
        project: { ...project, environmentId: "different" },
        bot: { home: true, id: "bot" },
      },
    });
    pick(origin, bot);
    expect(test.dispatch).toHaveBeenCalledOnce();
    expect(test.home).toHaveBeenCalledExactlyOnceWith(bot);
    pick(origin, { ...bot, homeThreadId: "created" });
    expect(test.open).toHaveBeenCalledExactlyOnceWith({ environmentId, threadId: "created" });
    pick(origin, { ...bot, revision: 4 });
    expect(node.textContent).toBe("Return");
    expect(test.alert).toHaveBeenCalledOnce();
    expect(test.open).toHaveBeenCalledOnce();
    pick({ kind: "thread", threadId: ThreadId.make("lead"), leadRevision: 1 }, bot);
    expect(test.open).toHaveBeenLastCalledWith({ environmentId, threadId: "lead" });
    // A plan needs no daily check beside it, and its brief never becomes a chat post.
    test.feed.mockReturnValue({
      team: [],
      items: [],
      results: [],
      morning: { plan: { id: "plan" } },
    });
    test.lead.mockReturnValue({ threadId, revision: 2, completed: true });
    act(() => root.render(<Worker />));
    expect(node.textContent).toBe("Morning plan");
    expect(test.feed).toHaveBeenLastCalledWith(
      expect.objectContaining({ leadRevision: 2, activeLeadRevision: null }),
    );
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("anchors a running brief by its due time and keeps review open when the result leaves", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const bot = { id: "solo", homeThreadId: null };
  const plan = { version: "saved-plan", state: "active" };
  const dueAt = "2026-12-30T16:00:00Z";
  const render = (state: string | null) => {
    const brief = state
      ? { plan, receipt: { state, dueAt, updatedAt: "2026-12-30T16:01:00Z" } }
      : null;
    test.feed.mockReturnValue({ team: [], items: [], results: [], weekday: { bot, brief } });
    act(() => root.render(<Home />));
  };
  function Home() {
    const jobs = useMobileJobPosts({
      environmentId,
      thread: null,
      enabled: true,
      home: { id: bot.id, home: true },
    });
    return [jobs.posts?.[0]?.createdAt, jobs.posts?.[0]?.content, jobs.review];
  }
  try {
    render("running");
    expect(node.textContent).toContain(dueAt);
    render("ready");
    expect(node.textContent).toContain(dueAt);
    act(() => node.querySelector("button")!.click());
    expect(test.dismiss).toHaveBeenCalled();
    render(null);
    expect(node.textContent).toBe(plan.version);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
