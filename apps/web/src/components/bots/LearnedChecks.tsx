import { type EnvironmentId, type LearnedCheck, LearnedCheckText } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useId, useState } from "react";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { useBots } from "./useBots";
import { useLearnedChecks } from "./useLearnedChecks";

type Learned = ReturnType<typeof useLearnedChecks>;
type Suggested = Extract<LearnedCheck, { status: "suggested" }>;

const validText = Schema.is(LearnedCheckText);
const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();
const time = (at: string) => new Date(at).toLocaleString();

function Conditions({ check, bot }: { check: LearnedCheck; bot: string }) {
  const gt = useGT();
  const file = check.check;
  return (
    <div className="grid gap-1 text-xs leading-5 text-muted-foreground wrap-anywhere">
      <span>
        {bot} · {check.projectTitle ?? gt("Unavailable project")}
      </span>
      {check.kind === "checkout" ? (
        <span>
          {gt("Browser regression test · guest checkout in Chromium at $49.99, $50 and $50.01")}
        </span>
      ) : (
        <>
          {file && (
            <span>
              <code>{file.path}</code> ·{" "}
              {file.expectation === "contains" ? gt("Must contain") : gt("Must not contain")}{" "}
              <code className="whitespace-pre-wrap">{file.text}</code>
            </span>
          )}
          <span>{gt("Text match only. It does not test how the project behaves.")}</span>
        </>
      )}
      <span>
        {gt("Last passed {time} · from commit {commit}", {
          time: time(check.passedAt),
          commit: check.baseSha.slice(0, 8),
        })}
      </span>
    </div>
  );
}

function CheckEditor({
  initial,
  pending,
  save,
  onSave,
  onCancel,
  cancel,
}: {
  initial: string;
  pending: boolean;
  save: string;
  onSave: (text: string) => void;
  onCancel: () => void;
  cancel: string;
}) {
  const gt = useGT();
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const text = oneLine(draft);
  const invalid = text !== "" && !validText(text);
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{gt("What the bot should remember")}</Label>
      <Textarea
        id={id}
        rows={3}
        maxLength={600}
        value={draft}
        aria-invalid={invalid}
        onChange={(event) => setDraft(event.target.value)}
      />
      {invalid && (
        <p role="alert" className="text-xs text-destructive-foreground">
          {gt("Use plain words. Leave out commands, links and email addresses.")}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" disabled={pending || !text || invalid} onClick={() => onSave(text)}>
          {save}
        </Button>
        <Button size="sm" variant="ghost-muted" disabled={pending} onClick={onCancel}>
          {cancel}
        </Button>
      </div>
    </div>
  );
}

function Suggestion({ check, bot, learned }: { check: Suggested; bot: string; learned: Learned }) {
  const gt = useGT();
  const { key, jobId, revision: tested } = check;
  const path = check.check?.path;
  const generic = gt(
    "After changing this file, ask for the saved file check and run the project’s own tests.",
  );
  const named = path
    ? gt(
        "After changing {path}, ask for the saved file check and run the project’s own tests. The file check only matches text.",
        { path },
      )
    : generic;
  const text =
    check.kind === "checkout"
      ? gt(
          "After changing guest checkout, ask for the saved checkout check. It tests guest totals at $49.99, $50 and $50.01.",
        )
      : validText(named)
        ? named
        : generic;
  return (
    <div className="grid min-w-0 gap-2">
      <div>
        <p className="font-medium">{gt("Save this check for {bot}?", { bot })}</p>
        <p className="text-xs leading-5">
          {gt(
            "You kept a result that passed. Only {bot} will remember this, only in this project, and only until the project folder, its scripts or {bot}’s apps change. It won’t start work or grant access.",
            { bot },
          )}
        </p>
      </div>
      <Conditions check={check} bot={bot} />
      <CheckEditor
        initial={text}
        pending={learned.pending}
        save={gt("Save check")}
        cancel={gt("Don’t save")}
        onSave={(value) =>
          void learned.submit({ action: "accept", key, jobId, tested, text: value })
        }
        onCancel={() => void learned.submit({ action: "decline", key, jobId, tested })}
      />
    </div>
  );
}

function Failure({ children }: { children: string | null }) {
  return (
    children && (
      <p role="alert" className="text-xs text-destructive-foreground">
        {children}
      </p>
    )
  );
}

function useBotName(environmentId: EnvironmentId, botId: string) {
  const gt = useGT();
  return (
    useBots(environmentId).data?.bots.find((bot) => bot.id === botId)?.name ?? gt("Unavailable bot")
  );
}

/** Appears under a kept result while its evidence still passes. */
export function CheckSuggestion({
  environmentId,
  botId,
  jobId,
}: {
  environmentId: EnvironmentId;
  botId: string;
  jobId: string;
}) {
  const gt = useGT();
  const learned = useLearnedChecks(environmentId, botId);
  const bot = useBotName(environmentId, botId);
  const check = learned.data?.checks.find(
    (item) => item.jobId === jobId && (item.status === "suggested" || item.status === "active"),
  );
  if (!check) return null;
  return (
    <section
      aria-label={gt("Reusable check")}
      className="grid min-w-0 gap-2 border-t border-foreground/10 pt-3 text-sm"
    >
      {check.status === "suggested" ? (
        <Suggestion key={check.key} check={check} bot={bot} learned={learned} />
      ) : (
        <p role="status">{gt("Check saved for {bot}", { bot })}</p>
      )}
      <Failure>{learned.error}</Failure>
    </section>
  );
}
