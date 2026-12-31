import {
  MAX_BOT_LABEL_LENGTH,
  MAX_BOT_NOTE_ALIASES,
  MAX_BOT_RULE_LENGTH,
  MAX_BOT_RULES_PER_SCOPE,
  type BotNote,
  type ProjectId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId, useState } from "react";
import { toDateTimeLocalValue } from "~/lib/dateTimeLocal";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { MessengerSwitch } from "./MessengerSwitch";
import { Textarea } from "../ui/textarea";

export type NoteDraft = {
  text: string;
  projectId: ProjectId | null;
  version?: string;
  aliasText?: string;
  expiry?: { value: string; incomplete: boolean };
  use?: "always" | "relevant";
};

export function noteAliases(input: string) {
  return [
    ...new Set(
      input
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}

export function noteLimits(draft: NoteDraft, active: readonly BotNote[], now: number) {
  const others = active.filter(
    (note) =>
      note.use === "always" &&
      note.version !== draft.version &&
      note.projectId === draft.projectId &&
      (!note.expiresAt || Date.parse(note.expiresAt) > now),
  );
  const full = others.length >= MAX_BOT_RULES_PER_SCOPE;
  const long = draft.text.trim().length > MAX_BOT_RULE_LENGTH;
  const aliases = noteAliases(draft.aliasText ?? "");
  const invalidAliases =
    aliases.length > MAX_BOT_NOTE_ALIASES || aliases.some((a) => a.length > MAX_BOT_LABEL_LENGTH);
  const value = draft.expiry?.value;
  const saved = draft.version && active.find((note) => note.version === draft.version)?.expiresAt;
  const date = value ? new Date(value) : null;
  const invalidExpiry =
    draft.expiry?.incomplete ||
    !!(
      date &&
      (!Number.isFinite(date.getTime()) ||
        date.getTime() <= now ||
        toDateTimeLocalValue(date) !== value)
    );
  const expiresAt =
    date && !invalidExpiry
      ? saved && toDateTimeLocalValue(new Date(saved)) === value
        ? saved
        : date.toISOString()
      : null;
  return { full, long, invalidAliases, invalidExpiry, expiresAt };
}

export function NoteOptions({
  draft,
  change,
  limits,
}: {
  draft: NoteDraft;
  change: (value: NoteDraft) => void;
  limits: ReturnType<typeof noteLimits>;
}) {
  const id = useId();
  const gt = useGT();
  const [expanded, setExpanded] = useState(() => !!(draft.aliasText || draft.expiry?.value));
  const always = draft.use === "always";
  const { full, long } = limits;
  return (
    <>
      <MessengerSwitch
        label={gt("Always include this note")}
        detail={gt("Keep up to {limit} standing rules in each scope, {length} characters each.", {
          limit: MAX_BOT_RULES_PER_SCOPE,
          length: MAX_BOT_RULE_LENGTH,
        })}
        checked={always}
        disabled={!always && (full || long)}
        change={(checked) => change({ ...draft, use: checked ? "always" : "relevant" })}
      />
      {always && (full || long) && (
        <p role="alert" className="text-xs text-warning-foreground">
          {full
            ? gt("Turn off another standing rule first.")
            : gt("Shorten this note or turn off the standing rule.")}
        </p>
      )}
      <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary
          aria-invalid={!!(limits.invalidAliases || limits.invalidExpiry)}
          className="cursor-pointer text-caption font-medium aria-invalid:text-destructive-foreground"
        >
          {gt("Aliases and expiration")}
        </summary>
        <div className="space-y-3 pt-3">
          <div className="space-y-1">
            <Label htmlFor={id + "-aliases"}>{gt("Search aliases")}</Label>
            <Textarea
              id={id + "-aliases"}
              rows={2}
              value={draft.aliasText ?? ""}
              aria-invalid={limits.invalidAliases}
              aria-describedby={id + "-alias-hint"}
              onChange={(event) => change({ ...draft, aliasText: event.target.value })}
            />
            <p
              id={id + "-alias-hint"}
              className={
                limits.invalidAliases
                  ? "text-xs text-destructive-foreground"
                  : "text-xs text-muted-foreground"
              }
            >
              {gt(
                "Add up to {limit} phrases, one per line. Each can be up to {length} characters.",
                {
                  limit: MAX_BOT_NOTE_ALIASES,
                  length: MAX_BOT_LABEL_LENGTH,
                },
              )}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor={id + "-expiry"}>{gt("Expires at (local time, optional)")}</Label>
            <Input
              id={id + "-expiry"}
              type="datetime-local"
              value={draft.expiry?.value ?? ""}
              aria-invalid={limits.invalidExpiry}
              onChange={(event) =>
                change({
                  ...draft,
                  expiry: {
                    value: event.currentTarget.value,
                    incomplete: event.currentTarget.validity.badInput,
                  },
                })
              }
            />
            {limits.invalidExpiry && (
              <p role="alert" className="text-xs text-destructive-foreground">
                {gt("Choose a future time or clear the date.")}
              </p>
            )}
          </div>
        </div>
      </details>
    </>
  );
}
