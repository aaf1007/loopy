import { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";
import { SharedReply } from "./SharedReply";

vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../threads/MobileBots", () => ({ MobileAssignmentAvatar: () => null }));
vi.mock("./MobileSideChat", () => ({
  SideChatButton: () => <button type="button">Open original</button>,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (value: unknown, select: (input: unknown) => unknown) => select(value),
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: {
    threadAtom: () => ({
      projection: {
        subagents: [
          {
            id: "worker",
            threadId: "chat",
            botAssignment: { lead: { id: "bolt" } },
            result: "Private result",
          },
        ],
      },
    }),
  },
}));
it("shows the shared edit only and cannot open a worker under a different lead", () => {
  const render = (leadId: string) =>
    renderToStaticMarkup(
      <SharedReply
        environmentId={EnvironmentId.make("mac")}
        notice={{ threadId: ThreadId.make("chat"), message: "Approved excerpt" }}
        source={{ taskId: NodeId.make("worker"), leadId, edited: true, name: "Scout" }}
      />,
    );
  const received = render("bolt");
  expect(received).toContain("Shared from Scout · edited by you");
  expect(received).toContain("Approved excerpt");
  expect(received).not.toContain("Private result");
  expect(received).toContain("Open original");
  expect(render("loopy")).not.toContain("Open original");
});
