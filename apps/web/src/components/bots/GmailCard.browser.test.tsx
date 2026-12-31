import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { GmailCard } from "./GmailCard";
import "~/index.css";

it.each(["send", "saveDraft"] as const)(
  "removes the %s action immediately on revocation or dispatch",
  async (operation) => {
    const sender = { key: "one", version: "first", from: "maya@example.invalid" };
    const envelope = { ...sender, operation, subject: "Invite", to: "sam@example.invalid" };
    const commands: string[] = [];
    const props = {
      account: { ...sender, send: true, saveDraft: true },
      delivery: { envelope, state: "review" as const },
      text: "Thanks, Sam.",
      pending: false,
      confirm: () => commands.push("confirm"),
      edit: () => commands.push("edit"),
      discard: () => commands.push("discard"),
      check: () => commands.push("check"),
    };
    const sending = operation === "send";
    await using screen = await render(<GmailCard {...props} />);
    const button = (name: string) => screen.getByRole("button", { name, exact: true });
    await expect.element(screen.getByText(envelope.subject)).toBeVisible();
    await expect.element(screen.getByText(envelope.to)).toBeVisible();
    const submit = button(sending ? "Send email" : "Save in Gmail");
    await button(sending ? "Don’t send" : "Discard").click();
    await button("Edit").click();
    await screen.rerender(<GmailCard {...props} account={null} />);
    await expect.element(submit).not.toBeInTheDocument();
    await button("Check access").click();
    expect(commands).toEqual(["discard", "edit", "check"]);
    await screen.rerender(<GmailCard {...props} />);
    await submit.click();
    expect(commands.at(-1)).toBe("confirm");
    const unknown = { envelope, state: "unknown" as const };
    await screen.rerender(<GmailCard {...props} delivery={unknown} />);
    await expect.element(screen.getByText(/No confirmation/)).toBeVisible();
    await expect.element(screen.getByText(envelope.to)).toBeVisible();
    await expect.element(screen.getByText(props.text)).toBeVisible();
    await expect.element(submit).not.toBeInTheDocument();
    await screen.rerender(<GmailCard {...props} delivery={{ envelope, state: "confirmed" }} />);
    await expect.element(submit).not.toBeInTheDocument();
    await screen.getByText(sending ? "Email sent." : "Draft saved in Gmail.").click();
    await expect.element(screen.getByText(props.text)).toBeVisible();
  },
);
