import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  ProviderInstanceId,
  type TeamRequest,
  type Teammate,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { serverEnvironment } from "~/state/server";
import { render } from "../../../test/render";
import { TeamRequestDialog } from "./TeamRequestDialog";

const rpc = vi.hoisted(() => ({ preview: vi.fn(), submit: vi.fn() }));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) =>
    command === serverEnvironment.botsTeamPreview ? rpc.preview : rpc.submit,
}));
vi.mock("./AgentProject", () => ({ useAgentProject: () => ({}), AgentProject: () => null }));
vi.mock(import("./TeamReview"), async (original) => ({
  ...(await original()),
  TeamModelPicker: ({ choose }) => (
    <button
      type="button"
      onClick={() =>
        choose({
          instanceId: ProviderInstanceId.make("local"),
          model: "Mine",
          destination: "d".repeat(64),
        })
      }
    >
      Choose Mine
    </button>
  ),
}));

it("only shares an approved preview once and rechecks file changes on Back", async () => {
  const parent = { environmentId: EnvironmentId.make("test"), threadId: ThreadId.make("work") };
  const scout: Teammate = {
    id: "scout",
    kind: "coding",
    revision: 2,
    enabled: true,
    name: "Scout",
    membership: { leadId: "bolt", role: "Reviewer" },
    modelSelection: null,
    toolCount: 0,
    homeThreadId: null,
    avatar: "Scout",
    pending: 0,
    needsReview: false,
  };
  const close = vi.fn();
  const finish = Promise.withResolvers<{ _tag: "Success" }>();
  rpc.submit.mockReturnValue(finish.promise);
  rpc.preview.mockImplementation(({ input }: { input: TeamRequest }) => ({
    _tag: "Success",
    value: {
      plan: {
        members: [{ ...scout, role: scout.membership.role, file: input.briefs[0]!.file }],
        host: "host",
        leadName: "Bolt",
        fingerprint: input.briefs[0]!.file,
      },
      files: [],
    },
  }));
  await using _screen = await render(
    <TeamRequestDialog
      parent={parent}
      lead={{ ...scout, id: "bolt", name: "Bolt" }}
      members={[scout]}
      home={false}
      projectId={ProjectId.make("cue")}
      projectName="Cue"
      draft
      close={close}
    />,
  );
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const share = button("Share & start");
  await page.getByRole("textbox").fill("Check captions.");
  await share.click();
  await button("Choose Mine").click();
  for (const path of ["old.ts", "new.ts"]) {
    await page.getByRole("textbox").fill(path);
    await button("Preview").click();
    await expect.element(page.getByText("Scout · Reviewer")).toBeVisible();
    if (path === "old.ts") await button("Back").click();
  }
  expect(rpc.preview).toHaveBeenCalledTimes(2);
  expect(rpc.submit).not.toHaveBeenCalled();
  await share.click();
  await expect.element(share).toBeDisabled();
  expect(rpc.submit).toHaveBeenCalledExactlyOnceWith({
    environmentId: parent.environmentId,
    input: {
      action: "start",
      request: rpc.preview.mock.calls[1]![0].input,
      fingerprint: "new.ts",
    },
  });
  finish.resolve({ _tag: "Success" });
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("previews one private Home question, keeps excerpts on Back, and shares only the revised version", async () => {
  const parent = { environmentId: EnvironmentId.make("test"), threadId: ThreadId.make("home") };
  const lead = {
    id: "home",
    revision: 4,
    kind: "bot" as const,
    name: "Loopy",
    avatar: "Sunny" as const,
    enabled: true,
    modelSelection: null,
    toolCount: 0,
    homeThreadId: parent.threadId,
    pending: 0,
    needsReview: false,
  };
  rpc.preview.mockReset().mockImplementation(({ input }: { input: TeamRequest }) => ({
    _tag: "Success",
    value: {
      plan: {
        members: [],
        host: "localhost",
        leadName: lead.name,
        fingerprint: input.research?.[0]?.title,
      },
      files: [],
    },
  }));
  const close = vi.fn();
  rpc.submit.mockReset().mockResolvedValue({ _tag: "Success" });
  await using _screen = await render(
    <TeamRequestDialog
      parent={parent}
      lead={lead}
      home
      members={[]}
      draft={false}
      projectId={null}
      projectName={undefined}
      close={close}
      research
    />,
  );
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByRole("textbox", { name, exact: true });
  await field("Question").fill("When?");
  await field("Source 1").fill("Calendar");
  await field("Excerpt 1").fill("x".repeat(3001));
  await button("Choose Mine").click();
  await expect.element(button("Preview")).toBeDisabled();
  await expect.element(page.getByText("3001 / 3000")).toBeVisible();
  await field("Excerpt 1").fill("Originally May");
  await button("Add source").click();
  await expect.element(button("Preview")).toBeDisabled();
  await field("Source 2").fill("Revised");
  await field("Excerpt 2").fill("Now June");
  await button("Add source").click();
  await expect.element(button("Add source")).not.toBeInTheDocument();
  await button("Remove Source 3").click();
  await button("Remove Source 1").click();
  await button("Preview").click();
  await expect.element(page.getByRole("paragraph").filter({ hasText: "Now June" })).toBeVisible();
  await expect.element(page.getByText("Originally May")).not.toBeInTheDocument();
  expect(rpc.submit).not.toHaveBeenCalled();
  await button("Back").click();
  await expect.element(field("Excerpt 1")).toHaveValue("Now June");
  await field("Source 1").fill("Corrected");
  await button("Preview").click();
  await button("Share & start").click();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  const { id, revision } = lead;
  expect(rpc.submit).toHaveBeenCalledExactlyOnceWith({
    environmentId: parent.environmentId,
    input: {
      action: "start",
      fingerprint: "Corrected",
      request: {
        id: expect.any(String),
        threadId: null,
        draft: false,
        lead: { id, revision },
        projectId: null,
        model: { instanceId: "local", model: "Mine", destination: "d".repeat(64) },
        research: [{ title: "Corrected", text: "Now June" }],
        briefs: [{ member: { id, revision }, text: "When?" }],
      },
    },
  });
});
