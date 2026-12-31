import type { GmailReview } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import "~/index.css";
import { GmailEditor } from "./GmailEditor";

const sender = { from: "maya@example.invalid", key: "one", version: "one" };
const account = { ...sender, send: true, saveDraft: true };
const envelope: GmailReview = { ...sender, to: "", subject: "", operation: "saveDraft" };
const text = "Thanks for the heads-up.";
const config = {
  account,
  initial: { envelope, text },
  pending: false,
  editing: false,
  error: null,
  close: () => {},
};

it("only proposes a single recipient and an explicit Gmail action for review", async () => {
  const reviews: unknown[] = [];
  await using _screen = await render(
    <GmailEditor {...config} review={(item) => reviews.push(item)} />,
  );
  const dialog = page.getByRole("dialog");
  const submit = dialog.getByRole("button", { name: "Review email" });
  const to = dialog.getByRole("textbox", { name: "To", exact: true });
  await expect.element(to).toHaveFocus();
  await to.fill("one@example.invalid,two@example.invalid");
  await dialog.getByRole("textbox", { name: "Subject" }).fill("Snoodle invite");
  await expect.element(submit).toBeDisabled();
  await to.fill("sam@example.invalid");
  await expect.element(submit).toBeEnabled();
  await dialog.getByRole("button", { name: "Send email" }).click();
  expect(reviews).toEqual([]);
  await submit.click();
  expect(reviews).toEqual([
    {
      envelope: {
        ...sender,
        to: "sam@example.invalid",
        subject: "Snoodle invite",
        operation: "send",
      },
      text,
    },
  ]);
});

it("preserves an edit when the account changes and never rebinds it", async () => {
  const props = {
    ...config,
    editing: true,
    initial: { envelope: { ...envelope, to: "sam@example.invalid", subject: "Invite" }, text },
    review: () => {},
  };
  await using screen = await render(<GmailEditor {...props} />);
  const dialog = page.getByRole("dialog");
  const body = dialog.getByRole("textbox", { name: "Draft reply" });
  await expect.element(body).toHaveFocus();
  await body.fill("A changed reply.");
  await dialog.getByRole("button", { name: "sam@example.invalid" }).click();
  await expect.element(dialog.getByRole("textbox", { name: "Subject" })).toHaveValue("Invite");
  await screen.rerender(
    <GmailEditor
      {...props}
      account={{ ...account, version: "two", from: "other@example.invalid" }}
    />,
  );
  await expect.element(dialog.getByRole("button", { name: "Save draft" })).toBeDisabled();
  await expect.element(dialog.getByRole("alert")).toBeVisible();
  await expect.element(body).toHaveValue("A changed reply.");
  await expect.element(dialog.getByText("maya@example.invalid")).toBeVisible();
});
