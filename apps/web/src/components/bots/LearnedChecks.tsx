import {
  type BotDocument,
  type EnvironmentId,
  type LearnedCheck,
  LearnedCheckText,
  type ProjectCheck,
  type ProjectId,
  type ProjectObservation,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useId, useState } from "react";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { openBotPanel } from "./botPanel";
import { useBots } from "./useBots";
import { useLearnedChecks } from "./useLearnedChecks";

type Learned = ReturnType<typeof useLearnedChecks>;
type Suggested = Extract<LearnedCheck, { status: "suggested" }>;
type Saved = Exclude<LearnedCheck, Suggested>;

const validText = Schema.is(LearnedCheckText);
const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();
const time = (at: string) => new Date(at).toLocaleString();

function Conditions({ check, bot }: { check: LearnedCheck; bot: string }) {
  const gt = useGT();
  const file = check.check;
  const prior = check.status === "suggested" && check.priorPass;
  const passed = { time: time(check.passedAt) };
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
      {check.viewport && (
        <span>
          {check.viewport.width} × {check.viewport.height} px
        </span>
      )}
      <span>
        {check.passedIn === "worktree"
          ? gt("Passed in the private worktree at {time}", passed)
          : check.passedIn === "project"
            ? gt("Passed in the project folder at {time}", passed)
            : gt("Last passed {time}", passed)}
      </span>
      <details>
        <summary className="w-fit cursor-pointer text-foreground">{gt("Test details")}</summary>
        {prior ? (
          <ul className="my-1.5 grid gap-1.5">
            {[check, prior].map((pass) => (
              <li key={pass.jobId}>
                <time dateTime={pass.passedAt} className="block text-foreground tabular-nums">
                  {time(pass.passedAt)}
                </time>
                {gt("Base {base} · Revision {revision}", {
                  base: pass.baseSha.slice(0, 8),
                  revision: pass.revision.slice(0, 8),
                })}
              </li>
            ))}
          </ul>
        ) : (
          <div>{gt("Base commit {commit}", { commit: check.baseSha.slice(0, 8) })}</div>
        )}
        {check.setup && (
          <span>
            {gt("Test {test} · Setup {setup}", {
              test: check.test.slice(0, 8),
              setup: check.setup.id.slice(0, 8),
            })}
            {check.approvedSetupId && check.approvedSetupId !== check.setup.id && (
              <> · {gt("Previously {setup}", { setup: check.approvedSetupId.slice(0, 8) })}</>
            )}
          </span>
        )}
      </details>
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
          {gt("Use plain words. Leave out shell symbols, web links and email addresses.")}
        </p>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="pill"
          variant="inverse"
          disabled={pending || !text || invalid}
          onClick={() => onSave(text)}
        >
          {save}
        </Button>
        <Button size="pill" variant="ghost-muted" disabled={pending} onClick={onCancel}>
          {cancel}
        </Button>
      </div>
    </div>
  );
}

function Suggestion({ check, bot, learned }: { check: Suggested; bot: string; learned: Learned }) {
  const gt = useGT();
  const { key, jobId, revision: tested } = check;
  if (!check.setup) return null;
  const { id: setupId } = check.setup;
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
          {check.priorPass
            ? gt(
                "You kept this check in separate repairs. {bot} can recall it in this project. Saving it won’t run anything or change access.",
                { bot },
              )
            : gt(
                "You kept a passing result. Save the note for {bot} in this project only. It won’t start work or grant access.",
                { bot },
              )}
        </p>
      </div>
      <Conditions check={check} bot={bot} />
      <CheckEditor
        key={JSON.stringify([jobId, tested, setupId])}
        initial={text}
        pending={learned.pending}
        save={gt("Save check")}
        cancel={gt("Don’t save")}
        onSave={(value) =>
          void learned.submit({ action: "accept", key, jobId, tested, setupId, text: value })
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
        <p role="status">
          {check.status === "active" && check.current
            ? gt("Check saved for {bot}", { bot })
            : gt("{bot} isn’t using this check. It needs a new pass.", { bot })}
        </p>
      )}
      <Failure>{learned.error}</Failure>
      <div>
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => openBotPanel({ environmentId, botId, tab: "memory" })}
        >
          {gt("Manage checks")}
        </Button>
      </div>
    </section>
  );
}

function SetupReview({
  setup,
  bot,
  pending,
  onConfirm,
}: {
  setup: NonNullable<LearnedCheck["setup"]>;
  bot: string;
  pending: boolean;
  onConfirm: (id: string) => void;
}) {
  const gt = useGT();
  const [reviewing, setReviewing] = useState(false);
  return reviewing ? (
    <div className="grid w-full gap-2 rounded-xl bg-muted p-3 text-xs leading-5">
      <p>
        {gt("Current setup {setup} · Project scripts {scripts} · Tools {tools}", {
          setup: setup.id.slice(0, 8),
          scripts: setup.scripts,
          tools: setup.tools,
        })}
      </p>
      <p>
        {gt(
          "If the file passes, {bot} will use the note above with this setup. This reads one file and grants no access.",
          { bot },
        )}
      </p>
      <div className="flex flex-wrap gap-1">
        <Button
          size="pill"
          variant="inverse"
          disabled={pending}
          onClick={() => onConfirm(setup.id)}
        >
          {gt("Check and use again")}
        </Button>
        <Button
          size="pill"
          variant="ghost-muted"
          disabled={pending}
          onClick={() => setReviewing(false)}
        >
          {gt("Cancel")}
        </Button>
      </div>
    </div>
  ) : (
    <Button size="xs" variant="outline" disabled={pending} onClick={() => setReviewing(true)}>
      {gt("Review setup")}
    </Button>
  );
}

function SavedCheck({ check, bot, learned }: { check: Saved; bot: string; learned: Learned }) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const [last, setLast] = useState<(ProjectObservation & { version: string }) | null>(null);
  const { version, status } = check;
  const { pending, submit } = learned;
  const seen = last?.version === version ? last : null;
  const readable = check.kind === "file" && check.check !== null;
  const run = async (setupId?: string) => {
    setLast(null);
    const observation = (
      await submit(setupId ? { action: "renew", version, setupId } : { action: "check", version })
    )?.observation;
    if (observation) setLast({ ...observation, version });
  };
  return (
    <li className="grid gap-2 border-b py-3 last:border-0">
      {status === "active" && (
        <span role="status" className="text-xs font-medium">
          {check.status === "active" && check.current
            ? gt("Note in use")
            : check.projectTitle === null
              ? gt("Not in use · project unavailable")
              : gt("Not in use · needs a new pass")}
        </span>
      )}
      {status === "declined" ? (
        <span className="text-xs font-medium">{gt("Not saved")}</span>
      ) : draft !== null ? (
        <CheckEditor
          initial={check.text}
          pending={pending}
          save={gt("Save")}
          cancel={gt("Cancel")}
          // The version comes from when editing began, so a newer edit elsewhere is never overwritten.
          onSave={async (text) => {
            if (await submit({ action: "edit", version: draft, text })) setDraft(null);
          }}
          onCancel={() => setDraft(null)}
        />
      ) : (
        <p className="text-sm wrap-anywhere">{check.text}</p>
      )}
      <Conditions check={check} bot={bot} />
      {status === "active" && !check.current && check.projectTitle !== null && (
        <p className="text-xs">
          {check.kind === "file"
            ? gt(
                "The project folder, its scripts or this bot’s apps changed. Check the file again to keep using this.",
              )
            : gt(
                "The project, its scripts, this bot’s apps or the test changed. Keep a new passing checkout result to use this again.",
              )}
        </p>
      )}
      {seen && (
        <p
          role="status"
          className={
            seen.passed
              ? "text-xs font-medium text-success-foreground"
              : "text-xs font-medium text-warning-foreground"
          }
        >
          {seen.passed
            ? gt("Passed in the project folder at {time}", { time: time(seen.checkedAt) })
            : gt("Failed in the project folder at {time}", { time: time(seen.checkedAt) })}
        </p>
      )}
      {draft === null && (
        <div className="flex flex-wrap gap-1">
          {status === "active" && (
            <>
              {readable && !check.current && check.setup && (
                <SetupReview
                  key={version + check.setup.id}
                  setup={check.setup}
                  bot={bot}
                  pending={pending}
                  onConfirm={(setupId) => void run(setupId)}
                />
              )}
              {readable && check.current && (
                <Button size="xs" variant="outline" disabled={pending} onClick={() => void run()}>
                  {gt("Check project file")}
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={pending}
                onClick={() => setDraft(version)}
              >
                {gt("Edit")}
              </Button>
              <Button
                size="xs"
                variant="ghost-destructive"
                disabled={pending}
                onClick={() => void submit({ action: "forget", version })}
              >
                {gt("Forget")}
              </Button>
            </>
          )}
          {status === "archived" && (
            <Button
              size="xs"
              variant="outline"
              disabled={pending}
              onClick={() => void submit({ action: "restore", version })}
            >
              {gt("Restore")}
            </Button>
          )}
          {status === "declined" && (
            <Button
              size="xs"
              variant="outline"
              disabled={pending}
              onClick={() => void submit({ action: "reconsider", version })}
            >
              {gt("Suggest again")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

type MemoryProject = { id: ProjectId; title: string; workspaceRoot: string };

function ForgetProject({
  profile,
  projects,
  checks,
  learned,
}: {
  profile: BotDocument;
  projects: readonly MemoryProject[];
  checks: readonly Saved[];
  learned: Learned;
}) {
  const gt = useGT();
  const [selected, select] = useState<ProjectId | null>(null);
  const active = profile.notes.filter((note) => note.status === "active");
  const ids = new Set(
    [...active, ...checks].map((item) => item.projectId).filter((id) => id !== null),
  );
  if (!ids.size) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">{gt("Forget project")}</summary>
      {[...ids].map((id) => {
        const project = projects.find((p) => p.id === id);
        const notes = active.filter((n) => n.projectId === id).length;
        const saved = checks.filter((c) => c.projectId === id).length;
        return (
          <div key={id} className="mt-2 grid gap-1.5 rounded-xl bg-muted p-3">
            <p className="font-medium">{project?.title ?? gt("Unavailable project")}</p>
            <p className="text-xs text-muted-foreground wrap-anywhere">
              <bdi dir="ltr">{project?.workspaceRoot ?? id}</bdi>
            </p>
            {selected === id ? (
              <>
                <p>
                  {gt(
                    "Stop {bot} using this project’s saved notes ({notes}) and checks ({checks})? You can restore them individually. Other projects and bot-wide notes stay as they are.",
                    { bot: profile.name, notes, checks: saved },
                  )}
                </p>
                {notes > 0 && (
                  <p className="text-xs">
                    {gt(
                      "Changing saved notes updates the bot. You may need to review existing approvals again.",
                    )}
                  </p>
                )}
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="outline"
                    size="pill"
                    disabled={learned.pending}
                    onClick={() => select(null)}
                  >
                    {gt("Cancel")}
                  </Button>
                  <Button
                    variant="ghost-destructive"
                    size="pill"
                    disabled={learned.pending}
                    onClick={() =>
                      void learned.submit({
                        action: "forgetProject",
                        projectId: id,
                        botRevision: profile.revision,
                      })
                    }
                  >
                    {gt("Forget saved items")}
                  </Button>
                </div>
              </>
            ) : (
              <div>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={learned.pending}
                  onClick={() => select(id)}
                >
                  {gt("Review items")}
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </details>
  );
}

export function BotChecks({
  environmentId,
  profile,
  projects,
}: {
  environmentId: EnvironmentId;
  profile: BotDocument;
  projects: readonly MemoryProject[];
}) {
  const { id: botId, name: bot } = profile;
  const gt = useGT();
  const id = useId();
  const learned = useLearnedChecks(environmentId, botId);
  const { data, pending, submit } = learned;
  if (!learned.available) return null;
  const suggested: Suggested[] = [];
  const active: Saved[] = [];
  const past: Saved[] = [];
  for (const check of data?.checks ?? []) {
    if (check.status === "suggested") suggested.push(check);
    else (check.status === "active" ? active : past).push(check);
  }
  return (
    <section aria-label={gt("Reusable checks")} className="grid gap-2 border-t pt-4">
      <h3 className="text-sm font-medium">{gt("Reusable checks")}</h3>
      {learned.failed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          {gt("Couldn’t load this bot’s checks.")}
          <Button size="xs" variant="outline" onClick={learned.retry}>
            {gt("Retry")}
          </Button>
        </div>
      )}
      {data && (
        <>
          {data.suggestions === "manual" ? (
            <p className="text-xs text-muted-foreground">
              {gt("Turn on memory suggestions in the profile to get new ones.")}
            </p>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor={id}>{gt("Suggest checks from results you keep")}</Label>
              <Switch
                id={id}
                checked={data.suggestions === "on"}
                disabled={pending}
                onCheckedChange={(on) => void submit({ action: on ? "resume" : "pause" })}
              />
            </div>
          )}
          <Failure>{learned.error}</Failure>
          {suggested.map((check) => (
            <Suggestion key={check.key} check={check} bot={bot} learned={learned} />
          ))}
          {active.length ? (
            <ul>
              {active.map((check) => (
                <SavedCheck key={check.key} check={check} bot={bot} learned={learned} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              {gt("No saved checks. Keep a passing project repair to review one.")}
            </p>
          )}
          <ForgetProject
            key={JSON.stringify([botId, profile.revision, data.revision])}
            profile={profile}
            projects={projects}
            learned={learned}
            checks={active}
          />
          {past.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm font-medium">
                {gt("Forgotten and unsaved checks ({count})", { count: past.length })}
              </summary>
              <ul>
                {past.map((check) => (
                  <SavedCheck key={check.version} check={check} bot={bot} learned={learned} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

/** Fills in a file check the user already approved. The request still needs its own review. */
export function SavedCheckPicker({
  environmentId,
  botId,
  projectId,
  value,
  onChange,
}: {
  environmentId: EnvironmentId;
  botId: string;
  projectId: ProjectId;
  value: ProjectCheck | null;
  onChange: (check: ProjectCheck) => void;
}) {
  const gt = useGT();
  const { data } = useLearnedChecks(environmentId, botId);
  const options = (data?.checks ?? []).flatMap((item) =>
    item.status === "active" && item.current && item.projectId === projectId && item.check
      ? [{ key: item.key, check: item.check }]
      : [],
  );
  if (!options.length) return null;
  const selected = options.find(
    ({ check }) =>
      check.path === value?.path &&
      check.expectation === value.expectation &&
      check.text === value.text,
  );
  const label = gt("Use a saved check");
  return (
    <Select
      value={selected?.key ?? ""}
      onValueChange={(key) => {
        const next = options.find((option) => option.key === key);
        if (next) onChange(next.check);
      }}
    >
      <SelectTrigger size="sm" className="min-w-0 w-full" aria-label={label}>
        <SelectValue>
          {selected ? gt("Saved check · {file}", { file: selected.check.path }) : label}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {options.map(({ key, check }) => (
          <SelectItem key={key} value={key}>
            {check.path} · {check.text}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
