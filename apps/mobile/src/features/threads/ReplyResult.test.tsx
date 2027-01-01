import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";
import { ReplyResult } from "./ReplyResult";

const state = vi.hoisted(() => ({
  select: vi.fn(),
  navigate: vi.fn(),
  press: () => {},
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: state.navigate }),
}));
vi.mock("../review/reviewState", () => ({ setReviewSelectedSectionId: state.select }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    accessibilityLabel,
    onPress,
  }: {
    accessibilityLabel: string;
    onPress: () => void;
  }) => {
    state.press = onPress;
    return <button type="button">{accessibilityLabel}</button>;
  },
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: {
    checkpointSummariesAtom: ({ environmentId }: { environmentId: string }) =>
      Atom.make(environmentId === "mac" ? [summary] : []),
    quietThreadAtom: () =>
      Atom.make({
        projection: {
          runs: [{ threadId, id: runId, status: "completed" }],
          visibleTurnItems: [
            {
              sourceThreadId: threadId,
              visibility: "local",
              position: 2,
              item: {
                threadId,
                runId,
                type: "command_execution",
                parentItemId: null,
                input: "node --test",
                status: "completed",
                exitCode: 0,
                reportedPassingTests: 9,
              },
            },
          ],
        },
      }),
  },
}));
const threadId = ThreadId.make("cue");
const runId = RunId.make("original");
const thread = { threadId, environmentId: EnvironmentId.make("mac") };
const message = { id: MessageId.make("answer"), runId, streaming: false };
const summary = {
  runId,
  checkpointTurnCount: 3,
  status: "ready",
  assistantMessageId: message.id,
  files: [{ path: "captions.ts", kind: "modified", additions: 1, deletions: 1 }],
  filesTotal: { count: 2, additions: 8, deletions: 1 },
};

it("opens the original turn on its own host only on a tap", () => {
  expect(renderToStaticMarkup(<ReplyResult thread={thread} message={message} />)).toContain(
    "Review changes · 2 files · +8 −1 · 9 passed",
  );
  expect(state.navigate).not.toHaveBeenCalled();
  expect(state.select).not.toHaveBeenCalled();
  state.press();
  expect(state.select).toHaveBeenCalledWith("mac:cue", "turn:3");
  expect(state.navigate).toHaveBeenCalledWith("ThreadReview", thread);
  expect(
    renderToStaticMarkup(
      <ReplyResult
        thread={{ ...thread, environmentId: EnvironmentId.make("other") }}
        message={message}
      />,
    ),
  ).toBe("");
  expect(
    renderToStaticMarkup(
      <ReplyResult thread={thread} message={{ ...message, id: MessageId.make("earlier") }} />,
    ),
  ).toBe("");
});
