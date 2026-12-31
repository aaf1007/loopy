import { possibleConflict } from "@t3tools/client-runtime/bot-memory-review";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  acceptsWorkRevision,
  type BotDocument,
  type BotMemoryChange,
  type BotNote,
  type ProjectId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { toDateTimeLocalValue } from "~/lib/dateTimeLocal";
import { useProjects, useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { openBotPanel, type BotPanel } from "./botPanel";
import { BotChecks } from "./LearnedChecks";
import { MemorySearch } from "./MemorySearch";
import { ProfileMemory } from "./ProfileMemory";
import { ProfileNoteDialog } from "./ProfileNoteDialog";
import type { TeamChat } from "./chatDock";
import { useBotWrite } from "./useBots";
import { NoteOptions, noteAliases, noteLimits, type NoteDraft } from "./NoteOptions";

function focusNote(field: HTMLTextAreaElement | null) {
  field?.focus({ preventScroll: true });
}

export function BotMemory({
  target,
  document,
  editor,
  conversation,
}: {
  target: BotPanel;
  document: BotDocument;
  editor?: { draft: NoteDraft | null; setDraft: (value: NoteDraft | null) => void };
  conversation?: TeamChat;
}) {
  const gt = useGT();
  const { environmentId, threadId } = target;
  const projectOnly = !!document.membership && document.kind === "coding";
  const personalOnly = !!document.membership && document.kind === "bot";
  const config = useServerConfigs().get(environmentId);
  const scratch = config?.scratchWorkspaceRoot;
  const supported = config?.environment.capabilities.botMemorySearch;
  const projects = useProjects().filter(
    (item) => item.environmentId === environmentId && !isScratchProject(item, scratch),
  );
  const last = useEnvironmentQuery(
    threadId ? serverEnvironment.botsLastTurn({ environmentId, input: { threadId } }) : null,
  );
  const [deletion, setDeletion] = useState<{ version: string; revision: number } | null>(null);
  const canDelete = config?.environment.capabilities.botMemoryDelete;
  const [quickNote, setQuickNote] = useState<NoteDraft | null>(null);
  const { draft, setDraft } = editor ?? { draft: quickNote, setDraft: setQuickNote };
  const { save, saving, error } = useBotWrite(environmentId);
  async function apply(change: BotMemoryChange) {
    const result = await save({
      type: "memory",
      ...(document.membership && { leadId: document.membership.leadId }),
      id: document.id,
      revision: document.revision,
      ...(!conversation &&
        threadId &&
        !document.membership &&
        config?.environment.capabilities.botMemoryActivity && { activityThreadId: threadId }),
      change,
    });
    if (!result) return;
    if (change.action === "remember" && !change.version && result.noteVersion)
      conversation?.recordNote?.(result.noteVersion, "remember");
    else if (change.action === "forget" || change.action === "restore")
      conversation?.recordNote?.(change.version, change.action);
    setDraft(null);
  }
  const projectName = (id: ProjectId | null) =>
    id === null
      ? gt("All chats with this bot")
      : (projects.find((item) => item.id === id)?.title ?? gt("Unavailable project"));
  const remember = ({ aliasText, expiry, ...note }: NoteDraft, replaceVersion?: string) =>
    void apply({
      action: "remember",
      ...note,
      ...(replaceVersion && { replaceVersion }),
      ...(expiry && limits && { expiresAt: limits.expiresAt }),
      ...(aliasText !== undefined && { aliases: noteAliases(aliasText) }),
      text: note.text.trim(),
      sourceThreadId: document.membership ? null : (threadId ?? null),
    });
  const suggested = document.notes.filter((note) => note.status === "suggested");
  const active = document.notes.filter((note) => note.status === "active");
  const now = Date.parse(useNowMinute() + ":00Z");
  const limits = draft && noteLimits(draft, active, now);
  const archived = document.notes.filter((note) => note.status === "archived");
  const deleting =
    canDelete && deletion?.revision === document.revision
      ? archived.find((note) => note.version === deletion.version)
      : undefined;
  const turn = last.data?.id === document.id ? last.data : null;
  function row(note: BotNote) {
    const pending = note.status === "suggested";
    const conflict = pending ? possibleConflict(note, active, now) : undefined;
    const canReplace = config?.environment.capabilities.botMemoryReplace && conflict;
    const included = turn?.versions.includes(note.version);
    const reason = turn?.matches?.find((match) => match.version === note.version)?.reason;
    const detail =
      reason &&
      {
        rule: gt("Standing rule"),
        keyword: gt("Matched words"),
        alias: gt("Matched an alias"),
        semantic: gt("Similar meaning"),
        check: gt("Saved check"),
      }[reason];
    const { text, projectId, version, procedure } = note;
    const sourceThreadId = procedure ? null : note.sourceThreadId;
    return (
      <li key={version} className="space-y-1.5 border-b py-3 last:border-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="max-w-full truncate font-medium">{projectName(projectId)}</span>
          {note.use === "always" && (!included || reason !== "rule") && (
            <span>{gt("Standing rule")}</span>
          )}
          {note.expiresAt && (
            <span>
              {Date.parse(note.expiresAt) <= now
                ? gt("Expired")
                : gt("Expires {date}", {
                    date: new Date(note.expiresAt).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  })}
            </span>
          )}
          {included && (
            <span className="text-(--chat-focus)">
              {[gt("Included last turn"), detail].filter(Boolean).join(" · ")}
            </span>
          )}
          {note.sourceMessageId && <span>{gt("From your message")}</span>}
          {pending && !note.sourceMessageId && !procedure && (
            <span>{gt("Suggested by {name}", { name: document.name })}</span>
          )}
          {sourceThreadId && (note.sourceMessageId || pending) && <span aria-hidden="true">·</span>}
          {sourceThreadId &&
            (sourceThreadId === threadId ? (
              gt("This chat")
            ) : (
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(scopeThreadRef(environmentId, sourceThreadId))}
                onClick={() => openBotPanel(null)}
                className="underline underline-offset-2"
              >
                {gt("Source chat")}
              </Link>
            ))}
        </div>
        <p className="max-h-48 overflow-y-auto text-sm wrap-anywhere whitespace-pre-wrap">{text}</p>
        {procedure && (
          <div className="space-y-1 text-xs text-muted-foreground">
            <details>
              <summary className="w-fit cursor-pointer font-medium text-foreground">
                {gt("{runner} reported passing tests in three chats", { runner: procedure.runner })}
              </summary>
              <ul className="space-y-1 py-2">
                {procedure.evidence.map((pass, index) => (
                  <li key={pass.runId}>
                    <Link
                      to="/$environmentId/$threadId"
                      params={buildThreadRouteParams(scopeThreadRef(environmentId, pass.threadId))}
                      onClick={() => openBotPanel(null)}
                      className="block py-1.5 underline underline-offset-2 hover:text-foreground"
                    >
                      {gt("Chat {number} · {count} passed · {date}", {
                        number: index + 1,
                        count: pass.tests,
                        date: new Date(pass.passedAt).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }),
                      })}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
            {pending && (
              <p>
                {gt("Saving guides future work in this project. It grants no new permissions.")}
              </p>
            )}
          </div>
        )}
        {conflict && (
          <div className="space-y-1 rounded-lg bg-muted px-3 py-2 text-xs">
            <p className="font-medium">{gt("Compare with this saved note")}</p>
            <p className="max-h-36 overflow-auto wrap-anywhere whitespace-pre-wrap" dir="auto">
              {conflict.text}
            </p>
            {canReplace && (
              <p className="text-muted-foreground">
                {gt("Replacing keeps its settings. You can restore the previous version.")}
              </p>
            )}
          </div>
        )}
        {note.status === "archived" ? (
          <div className="flex flex-wrap gap-1">
            <Button
              size="xs"
              variant="outline"
              disabled={saving || !!draft}
              onClick={() => void apply({ action: "restore", version })}
            >
              {gt("Restore")}
            </Button>
            {canDelete && (
              <Button
                size="xs"
                variant="destructive-outline"
                disabled={saving}
                onClick={() => setDeletion({ version, revision: document.revision })}
              >
                {gt("Delete")}
              </Button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1 pt-1">
            {canReplace && (
              <button
                type="button"
                className="messenger-solid"
                disabled={saving}
                onClick={() => remember({ text, projectId, version }, canReplace.version)}
              >
                {gt("Replace saved note")}
              </button>
            )}
            {pending && (
              <button
                type="button"
                className={conflict ? "messenger-muted" : "messenger-solid"}
                disabled={saving}
                onClick={() => remember({ text, projectId, version })}
              >
                {conflict ? gt("Keep both") : gt("Remember")}
              </button>
            )}
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={saving || !!draft}
              onClick={() =>
                setDraft({
                  text,
                  projectId,
                  version,
                  ...(supported &&
                    note.expiresAt && {
                      expiry: {
                        value: toDateTimeLocalValue(new Date(note.expiresAt)),
                        incomplete: false,
                      },
                    }),
                  ...(supported && note.aliases && { aliasText: note.aliases.join("\n") }),
                  ...(supported && note.use && { use: note.use }),
                })
              }
            >
              {gt("Edit")}
            </Button>
            <Button
              size="xs"
              variant="ghost-destructive"
              disabled={saving || !!draft}
              onClick={() => void apply({ action: pending ? "dismiss" : "forget", version })}
            >
              {pending ? gt("Dismiss") : gt("Forget")}
            </Button>
          </div>
        )}
      </li>
    );
  }
  const settings = (supported ||
    (config?.environment.capabilities.learnedChecks && !document.membership)) && (
    <>
      <MemorySearch
        environmentId={environmentId}
        profile={document}
        fallback={turn?.search === "offline"}
        disabled={saving}
      />
      {!document.membership && (
        <BotChecks environmentId={environmentId} profile={document} projects={projects} />
      )}
    </>
  );
  if (conversation)
    return (
      <>
        <ProfileMemory
          conversation={conversation}
          now={now}
          profile={document}
          saving={saving}
          add={() => setDraft({ text: "", projectId: conversation.projectId ?? null })}
          review={() => openBotPanel({ ...target, tab: "memory" })}
          change={(change) => void apply(change)}
        />
        {!draft && error && (
          <p role="alert" className="messenger-note">
            {error}
          </p>
        )}
        {draft && (
          <ProfileNoteDialog
            conversation={conversation}
            name={document.name}
            error={error}
            saving={saving}
            submit={remember}
            close={() => setDraft(null)}
          />
        )}
      </>
    );
  if (draft)
    return (
      <>
        <div className="messenger-creation">
          <label className="messenger-field">
            {gt("What should {name} remember?", { name: document.name })}
            <textarea
              ref={focusNote}
              id="bot-note"
              rows={4}
              maxLength={12_000}
              placeholder={gt("Add a rule or a preference")}
              value={draft.text}
              onChange={(event) => setDraft({ ...draft, text: event.target.value })}
            />
          </label>
          {!personalOnly && (
            <div className="messenger-field">
              {gt("Use in")}
              <Select
                disabled={
                  !!document.notes.find((note) => note.version === draft.version)?.procedure
                }
                value={draft.projectId ?? ""}
                onValueChange={(value) => {
                  const project = projects.find((item) => item.id === value);
                  if (project || value === "")
                    setDraft({ ...draft, projectId: project?.id ?? null });
                }}
              >
                <SelectTrigger size="messenger" variant="messenger" aria-label={gt("Memory scope")}>
                  <SelectValue>
                    {projectOnly && !draft.projectId
                      ? gt("Choose a project")
                      : projectName(draft.projectId)}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {!projectOnly && <SelectItem value="">{projectName(null)}</SelectItem>}
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          )}
          {supported && limits && <NoteOptions draft={draft} change={setDraft} limits={limits} />}
          {error && (
            <p role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          )}
        </div>
        <div className="messenger-actions">
          <button type="button" disabled={saving} onClick={() => setDraft(null)}>
            {gt("Cancel")}
          </button>
          <button
            type="button"
            className="messenger-solid"
            disabled={
              saving ||
              !draft.text.trim() ||
              (projectOnly && !draft.projectId) ||
              limits?.invalidExpiry ||
              limits?.invalidAliases ||
              (draft.use === "always" && (limits?.full || limits?.long))
            }
            onClick={() => remember(draft)}
          >
            {gt("Save memory")}
          </button>
        </div>
      </>
    );
  return (
    <>
      {turn && !acceptsWorkRevision(document, turn.revision) && (
        <p role="status" className="text-xs text-muted-foreground">
          {gt("This bot changed since the last turn. The next turn will use the latest version.")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      {suggested.length > 0 && (
        <div className="border-b pb-1">
          <h3 className="text-sm font-medium">{gt("Memory suggestions")}</h3>
          <ul>{suggested.map(row)}</ul>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {(!!active.length || !suggested.length) && (
          <h3 className="text-sm font-medium">{gt("Saved notes")}</h3>
        )}
        <button
          type="button"
          className="messenger-muted"
          disabled={saving}
          onClick={() =>
            setDraft({ text: "", projectId: personalOnly ? null : (target.projectId ?? null) })
          }
        >
          {gt("Add note")}
        </button>
      </div>
      {active.length ? (
        <ul>{active.map(row)}</ul>
      ) : suggested.length ? null : (
        <p className="text-sm text-muted-foreground">
          {document.membership
            ? gt("No saved notes yet.")
            : gt(
                "No saved notes yet. Home uses bot-wide notes. Project notes stay with their project across worktrees.",
              )}
        </p>
      )}
      {archived.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {gt("Forgotten notes and earlier versions ({count})", { count: archived.length })}
          </summary>
          <p className="mt-2 text-xs text-muted-foreground">
            {gt(
              "Forgotten notes stay out of future recall. Earlier messages may still contain them.",
            )}
          </p>
          <ul>{archived.map(row)}</ul>
        </details>
      )}
      {deleting && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeletion(null);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt("Delete this version?")}</AlertDialogTitle>
              <AlertDialogDescription>
                {gt(
                  "This removes the saved version from this host. Earlier messages stay in your chats. You can’t undo this.",
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="mx-6 mb-6 max-h-[min(8rem,24dvh)] overflow-auto rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere">
              <div className="mb-1 text-xs text-muted-foreground">
                {projectName(deleting.projectId)}
              </div>
              <p>{deleting.text}</p>
            </div>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" size="pill" />}>
                {gt("Cancel")}
              </AlertDialogClose>
              <Button
                variant="destructive"
                size="pill"
                disabled={saving}
                onClick={() => {
                  setDeletion(null);
                  void apply({ action: "delete", version: deleting.version });
                }}
              >
                {gt("Delete permanently")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
      {settings &&
        ((suggested.length || active.length) &&
        !(document.localSearch && turn?.search === "offline") ? (
          <details>
            <summary className="cursor-pointer text-sm font-medium">
              {gt("Memory settings")}
            </summary>
            <div className="mt-3 space-y-3">{settings}</div>
          </details>
        ) : (
          settings
        ))}
    </>
  );
}
