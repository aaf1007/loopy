import {
  MAX_BOT_RULE_LENGTH,
  MAX_BOT_RULES_PER_SCOPE,
  type BotNote,
  type ProjectId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId } from "react";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";

export type NoteDraft = {
  text: string;
  projectId: ProjectId | null;
  version?: string;
  use?: "always" | "relevant";
};

export function ruleLimits(draft: NoteDraft, active: readonly BotNote[], now: number) {
  const others = active.filter(
    (note) =>
      note.use === "always" &&
      note.version !== draft.version &&
      note.projectId === draft.projectId &&
      (!note.expiresAt || Date.parse(note.expiresAt) > now),
  );
  const full = others.length >= MAX_BOT_RULES_PER_SCOPE;
  const long = draft.text.trim().length > MAX_BOT_RULE_LENGTH;
  return { full, long };
}

export function NoteOptions({
  draft,
  change,
  limits,
}: {
  draft: NoteDraft;
  change: (value: NoteDraft) => void;
  limits: ReturnType<typeof ruleLimits>;
}) {
  const id = useId();
  const gt = useGT();
  const always = draft.use === "always";
  const { full, long } = limits;
  return (
    <div className="flex items-start gap-2 py-1">
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor={id}>{gt("Always include this note")}</Label>
        <p className="text-xs text-muted-foreground" id={id + "-hint"}>
          {gt("Keep up to {limit} standing rules in each scope, {length} characters each.", {
            limit: MAX_BOT_RULES_PER_SCOPE,
            length: MAX_BOT_RULE_LENGTH,
          })}
        </p>
        {always && (full || long) && (
          <p role="alert" className="text-xs text-warning-foreground">
            {full
              ? gt("Turn off another standing rule first.")
              : gt("Shorten this note or turn off the standing rule.")}
          </p>
        )}
      </div>
      <Switch
        id={id}
        aria-describedby={id + "-hint"}
        checked={always}
        disabled={!always && (full || long)}
        onCheckedChange={(checked) => change({ ...draft, use: checked ? "always" : "relevant" })}
      />
    </div>
  );
}
