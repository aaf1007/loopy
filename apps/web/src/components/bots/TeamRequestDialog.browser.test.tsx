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
