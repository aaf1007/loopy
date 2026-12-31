import type { Teammate } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { TeamBriefEditor } from "./TeamBriefEditor";

const member = (name: string, kind: Teammate["kind"] = "bot"): Teammate => ({
  id: name.toLowerCase(),
  revision: 2,
  name,
  kind,
  avatar: "Scout",
  enabled: true,
  modelSelection: null,
  pending: 0,
  toolCount: 0,
  needsReview: false,
  homeThreadId: null,
  membership: { leadId: "loopy", role: "Reviewer" },
});
const members = [member("Scout", "coding"), member("Echo"), member("Pip"), member("Bee")];
const button = (name: RegExp) => page.getByRole("button", { name });
const brief = (name: string) => page.getByRole("textbox", { name: `Assignment for ${name}` });
const start = button(/Share & start/);

it("keeps briefs separate, omits deselected drafts and caps the number of workers", async () => {
  const review = vi.fn();
  await using _screen = await render(
    <TeamBriefEditor
      lead="Loopy"
      members={members}
      projectName="Snoodle"
      projectPicker="Picker"
      close={vi.fn()}
      review={review}
    />,
  );
  await expect.element(start).toBeDisabled();
  await brief("Scout").fill("Check invite-demo.txt");
  await brief("Echo").fill("   ");
  await expect.element(start).toBeDisabled();
  await brief("Echo").fill("  Draft a reply. ");
  await button(/Pip/).click();
  await expect.element(button(/Bee/)).toBeDisabled();
  await button(/Pip/).click();
  await button(/Scout/).click();
  await expect.element(page.getByText("Picker")).not.toBeInTheDocument();
  await start.click();
  expect(review).toHaveBeenCalledWith(
    [{ member: { id: "echo", revision: 2 }, text: "Draft a reply." }],
    false,
  );
  await button(/Scout/).click();
  expect((brief("Scout").element() as HTMLTextAreaElement).value).toBe("Check invite-demo.txt");
  await start.click();
  expect(review).toHaveBeenLastCalledWith(
    [
      { member: { id: "scout", revision: 2 }, text: "Check invite-demo.txt" },
      { member: { id: "echo", revision: 2 }, text: "Draft a reply." },
    ],
    true,
  );
});

it("reopens just the stopped member’s brief at the current revision for a new review", async () => {
  const review = vi.fn();
  const previous = { member: { id: "scout", revision: 1 }, text: "Check invitations" };
  await using screen = await render(
    <TeamBriefEditor
      lead="Loopy"
      members={members}
      projectName="Snoodle"
      initial={[previous]}
      close={vi.fn()}
      review={review}
    />,
  );
  expect(screen.container.querySelectorAll("textarea")).toHaveLength(1);
  expect((brief("Scout").element() as HTMLTextAreaElement).value).toBe(previous.text);
  expect(review).not.toHaveBeenCalled();
  await start.click();
  expect(review).toHaveBeenCalledWith(
    [{ member: { id: "scout", revision: 2 }, text: previous.text }],
    true,
  );
});
