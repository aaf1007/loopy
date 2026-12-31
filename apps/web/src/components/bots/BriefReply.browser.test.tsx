import { EnvironmentId, type BriefSource, type BriefDraft, type FixJob } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { BriefReply, useReplyEdits } from "./BriefReply";

const source: BriefSource = {
  key: "support",
  revision: 1,
  kind: "mail",
  sample: true,
  label: "Support",
  account: "qa@example.invalid",
};
const entry = {
  id: "shipping",
  source: source.key,
  revision: 1,
  at: "2026-12-20T10:00:00.000Z",
  title: "Unexpected shipping",
  excerpt: "Why did my order cost $55?",
};
const text = "The private checkout passed the $50 check.";
const saved = {
  entry: entry.id,
  source,
  entryRevision: 1,
  version: 3,
  text,
  title: entry.title,
  review: false,
  checkoutChecked: true as const,
};
const checked = {
  jobId: "first",
  phase: "verified" as const,
  revision: 4,
  baselineId: "before",
  afterId: "after",
};

function Reply({
  job,
  draft,
}: {
  job?: Pick<FixJob, "jobId" | "phase" | "revision" | "baselineId" | "afterId">;
  draft?: BriefDraft;
}) {
  const edits = useReplyEdits();
  return (
    <BriefReply
      environmentId={EnvironmentId.make("test")}
      bot={{
        id: "6f9f3b8e-2d4c-4b7a-9e1f-0c5d2a7b8e41",
        revision: 1,
        name: "Loopy",
        avatar: "Loopy",
        enabled: true,
        modelSelection: null,
        pending: 0,
        toolCount: 0,
        needsReview: false,
        homeThreadId: null,
      }}
      entry={entry}
      access={{ sources: [source], version: "one", unavailable: false }}
      decision={{ entry: entry.id, source: entry.source, related: [], kind: "reply" }}
      result={{
        entries: [entry],
        decisions: [],
        drafts: draft ? [draft] : [],
        version: "one",
        observedAt: entry.at,
        coverage: [],
      }}
      {...edits.forEntry(entry)}
      saved={draft}
      job={job}
      zone="UTC"
      onChange={() => {}}
    />
  );
}

it.each(["kept", "editing"])(
  "requires review when the checkout result disappears (%s)",
  async (mode) => {
    const props = mode === "kept" ? { draft: saved } : {};
    await using screen = await render(<Reply {...props} job={checked} />);
    await screen.getByText(entry.title).first().click();
    const reply = screen.getByRole("textbox", { name: "Private reply" });
    if (mode === "editing") await reply.fill(text);
    const copy = screen.getByRole("button", { name: "Copy" });
    const keep = screen.getByRole("button", { name: "Keep" });
    await expect.element(copy).toBeEnabled();
    await screen.rerender(<Reply {...props} />);
    await expect.element(copy).toBeDisabled();
    await expect.element(keep).toBeDisabled();
    await expect.element(reply).toHaveValue(text);
    await screen.getByRole("button", { name: "I reviewed it" }).click();
    await expect.element(copy).toBeEnabled();
    await screen.rerender(
      <Reply {...props} job={{ ...checked, phase: "rechecking", afterId: null }} />,
    );
    await expect.element(copy).toBeDisabled();
    await screen.rerender(<Reply {...props} job={checked} />);
    await expect.element(copy).toBeEnabled();
    await reply.fill("We reran the local checkout and it passed.");
    await screen.rerender(<Reply {...props} />);
    await expect.element(copy).toBeDisabled();
  },
);

it("lets a draft be copied but not kept once its message leaves the Inbox", async () => {
  const { checkoutChecked: _, ...draft } = saved;
  await using screen = await render(<Reply draft={{ ...draft, review: true, missing: true }} />);
  await screen.getByText(entry.title).first().click();
  await expect.element(screen.getByText("Message unavailable").first()).toBeVisible();
  await expect
    .element(screen.getByText(/Loopy couldn’t find this message in your Inbox/))
    .toBeVisible();
  const copy = screen.getByRole("button", { name: "Copy" });
  await expect.element(copy).toBeDisabled();
  await screen.getByRole("button", { name: "I reviewed it" }).click();
  await expect.element(copy).toBeEnabled();
  await expect.element(screen.getByRole("button", { name: "Keep" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
});

it("keeps ordinary replies usable without a checkout", async () => {
  await using screen = await render(<Reply />);
  await screen.getByText(entry.title).first().click();
  await expect.element(screen.getByRole("button", { name: "Copy" })).toBeEnabled();
});

const envelope = {
  key: source.key,
  from: "qa@example.invalid",
  to: "customer@example.invalid",
  subject: "Order",
  version: "v1",
  operation: "send" as const,
};
it.each(["unknown", "confirmed"] as const)(
  "shows a %s Gmail receipt instead of offering to edit a sent reply",
  async (state) => {
    const draft = { ...saved, mail: { state, envelope, botRevision: 1 } };
    await using screen = await render(<Reply draft={draft} />);
    await screen.getByText(entry.title).first().click();
    await expect.element(screen.getByText(/Only on this host/)).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("textbox", { name: "Private reply" }))
      .not.toBeInTheDocument();
    for (const name of ["Keep", "Discard", "Send email", "Save in Gmail"])
      await expect
        .element(screen.getByRole("button", { name, exact: true }))
        .not.toBeInTheDocument();
    if (state === "confirmed") await screen.getByText("Email sent.", { exact: true }).click();
    else await expect.element(screen.getByText(/No confirmation/)).toBeVisible();
    await expect.element(screen.getByText(envelope.to)).toBeVisible();
    await expect.element(screen.getByText(text)).toBeVisible();
  },
);

it("keeps a local edit available for copying if a receipt arrives during editing", async () => {
  await using screen = await render(<Reply draft={saved} />);
  await screen.getByText(entry.title).first().click();
  await screen.getByRole("textbox", { name: "Private reply" }).fill("My unfinished edit");
  await screen.rerender(
    <Reply draft={{ ...saved, mail: { state: "confirmed", envelope, botRevision: 1 } }} />,
  );
  await expect.element(screen.getByText("Email sent.")).toBeVisible();
  await expect.element(screen.getByText("My unfinished edit")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Keep" })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Use latest" }).click();
  await expect.element(screen.getByText("My unfinished edit")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Email sent.")).toBeVisible();
});
