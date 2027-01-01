import { EnvironmentId, NodeId, ProjectId, RunId, type BotHandoff } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";
import { BotSessionNotice } from "./BotSessionNotice";

type Children = { children?: ReactNode };
vi.mock("react-native", () => ({
  Pressable: ({ children }: Children) => <button type="button">{children}</button>,
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../state/entities", () => ({ useProject: () => ({ title: "Cue" }) }));

const brief: BotHandoff = {
  sourceRunId: RunId.make("source"),
  leadId: "bolt",
  projectId: ProjectId.make("cue"),
  method: "automatic",
  goal: "Keep captions visible",
  request: "Check the exported frame",
  shared: "Frame 14",
  branch: "fix/captions",
  next: "paused",
  files: ["captions.ts"],
  jobs: [
    {
      id: NodeId.make("worker"),
      name: "Scout",
      title: "Check export",
      state: "stopped",
      revision: "a".repeat(40),
    },
  ],
};

function render(value: BotHandoff, expanded: boolean) {
  return renderToStaticMarkup(
    <BotSessionNotice
      environmentId={EnvironmentId.make("host")}
      brief={value}
      expanded={expanded}
      onToggle={() => {}}
    />,
  );
}

it("keeps the session divider quiet until the user expands it", () => {
  const closed = render(brief, false);
  expect(closed).toContain("Fresh session · Automatic");
  expect(closed).not.toContain(brief.goal);
  const expanded = render(brief, true);
  expect(expanded).toContain("Cue · fix/captions");
  expect(expanded).toContain("Paused · Check export");
  expect(expanded).toContain("Wait for the stopped work to be resumed.");
  expect(expanded).toContain("Drafts and unshared side messages stayed private.");
  expect(expanded).not.toContain("passed");
});

it("shows only the tests and results captured at that checkpoint", () => {
  const expanded = render(
    {
      ...brief,
      method: "manual",
      next: "review",
      result: "The hidden track was skipped",
      testReport: { runner: "Node.js", tests: 8 },
      jobs: [],
    },
    true,
  );
  expect(expanded).toContain("Fresh session · Manual");
  expect(expanded).toContain("The hidden track was skipped");
  expect(expanded).toContain("Node.js · 8 passed");
  expect(expanded).not.toContain("Scout");
});
