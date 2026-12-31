import { EnvironmentId, ProjectId, ProviderInstanceId, type TeamRequest } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { TeamReview, TeamModelPicker } from "./TeamReview";

vi.mock(import("~/state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: () => Atom.make(actual.EMPTY_SERVER_PROVIDERS),
      settingsValueAtom: () => Atom.make(null),
    },
  };
});

it("offers setup instead of silently selecting a different provider when none can work without tools", async () => {
  await using screen = await render(
    <TeamModelPicker
      environmentId={EnvironmentId.make("test")}
      projectId={null}
      model={null}
      choose={() => {}}
    />,
  );
  await expect.element(screen.getByText(/Settings → Providers/)).toBeVisible();
  expect(screen.container.querySelector("button")).toBeNull();
});

it("shows exactly which file accompanies each brief even when the preview arrives out of order", async () => {
  const scout = { id: "a", revision: 1, name: "Scout", role: "Check" };
  const echo = { id: "b", revision: 5, name: "Echo", role: "Write" };
  const request: TeamRequest = {
    id: "request",
    threadId: null,
    projectId: ProjectId.make("cue"),
    draft: false,
    lead: { id: "bolt", revision: 2 },
    model: {
      instanceId: ProviderInstanceId.make("studio"),
      model: "Studio",
      destination: "a".repeat(64),
    },
    briefs: [
      { member: echo, text: "Write a draft" },
      { member: scout, text: "Review timing" },
    ],
  };
  const excerpt = "<b>Private excerpt</b>";
  await using _screen = await render(
    <TeamReview
      request={request}
      preview={{
        plan: {
          host: "studio.test",
          projectTitle: "Cue",
          leadName: "Bolt",
          sourceRevision: "e".repeat(40),
          workspace: "b".repeat(64),
          fingerprint: "c".repeat(64),
          members: [
            { ...scout, kind: "coding", file: "timing.ts" },
            { ...echo, kind: "bot", file: null },
          ],
        },
        files: [{ memberId: scout.id, text: excerpt }],
      }}
    />,
  );
  await expect.element(page.getByText(/Studio · studio\.test/)).toBeVisible();
  await expect.element(page.getByText(/Up to 3 model calls/)).toBeVisible();
  const card = page.getByText("Scout · Check").element().parentElement!;
  expect(card.contains(page.getByText("Review timing").element())).toBe(true);
  expect(card.contains(page.getByText("Write a draft").element())).toBe(false);
  await page.getByText("Cue · eeeeeeeee · timing.ts").click();
  await expect.element(page.getByText(excerpt)).toBeVisible();
  expect(card.querySelector("b")).toBeNull();
});
