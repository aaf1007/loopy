import { threadKey } from "@t3tools/client-runtime/state/entities";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { canCoordinate, leadCandidates } from "@t3tools/client-runtime/state/threadLeads";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  LEAD_GOAL_LIMIT,
  LEAD_LINK_LIMIT,
  type ScopedThreadRef,
  type ThreadLeadSnapshot,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { useComposerHandleContext } from "../../composerHandleContext";
import { useThreadRouteRef } from "../../hooks/useThreadRouteTarget";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  useHiddenThreadKeys,
  useProject,
  useThreadShell,
  useThreadShellsForProjectRefs,
} from "../../state/entities";
import { useEnvironment, useEnvironments } from "../../state/environments";
import {
  leadDirectoryAtom,
  leadEditorAtom,
  threadLeads,
  useLeadLinkFamilies,
} from "../../state/threadLeads";
import { useOlderSettledShelf } from "../../state/olderSettledShelf";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { LeadStatus, LeadThreadIcon } from "./LeadStatus";

function LeadSubscription({ environmentId }: { environmentId: EnvironmentId }) {
  useAtomValue(leadDirectoryAtom(environmentId));
  return null;
}

export function LeadHost() {
  const { environments } = useEnvironments();
  const editor = useAtomValue(leadEditorAtom);
  return (
    <>
      {environments.map((environment) =>
        environment.serverConfig?.environment.capabilities.threadLeads === true ? (
          <LeadSubscription
            key={environment.environmentId}
            environmentId={environment.environmentId}
          />
        ) : null,
      )}
      {editor ? <LeadEditor key={scopedThreadKey(editor)} threadRef={editor} /> : null}
    </>
  );
}

function closeEditor() {
  appAtomRegistry.set(leadEditorAtom, null);
}

function LeadEditor({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const directory = useAtomValue(leadDirectoryAtom(environmentId));
  const writable = useAtomValue(threadLeads.write.permissionAtom(environmentId));
  const thread = useThreadShell(threadRef);
  const project = useProject(thread ? { environmentId, projectId: thread.projectId } : null);
  const environment = useEnvironment(environmentId);
  if (
    !writable ||
    !directory ||
    !thread ||
    !canCoordinate(thread) ||
    !project ||
    !environment ||
    project.archivedAt != null ||
    isScratchProject(project, environment.serverConfig?.scratchWorkspaceRoot) ||
    directory.leads.some((lead) => lead.linkedThreadIds.includes(threadRef.threadId))
  ) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{gt("Lead unavailable")}</DialogTitle>
            <DialogDescription>
              {gt("Check your connection and access to this project, then reopen the menu.")}
            </DialogDescription>
          </DialogHeader>
        </DialogPopup>
      </Dialog>
    );
  }
  return (
    <LeadForm
      thread={thread}
      directory={directory}
      project={project.title}
      host={environment.label}
    />
  );
}

function LeadForm({
  thread,
  directory,
  project,
  host,
}: {
  thread: EnvironmentThreadShell;
  directory: ThreadLeadSnapshot;
  project: string;
  host: string;
}) {
  const gt = useGT();
  const { environmentId, projectId, id } = thread;
  const current = directory.leads.find((lead) => lead.threadId === id);
  useLeadLinkFamilies(environmentId, current?.linkedThreadIds);
  const older = useOlderSettledShelf({
    scopes: [{ environmentId, projectIds: [projectId] }],
    expanded: true,
    visibleCount: 0,
  });
  const [initial] = useState(() => ({
    lead: current,
    revision: current?.revision ?? directory.revision,
  }));
  const [goal, setGoal] = useState(initial.lead?.goal ?? "");
  const [selected, setSelected] = useState(() => new Set(initial.lead?.linkedThreadIds));
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const write = useAtomCommand(threadLeads.write, { reportFailure: false });
  const route = useThreadRouteRef();
  const composer = useComposerHandleContext();
  const threads = useThreadShellsForProjectRefs([{ environmentId, projectId }]);
  const hidden = useHiddenThreadKeys();
  const choices = leadCandidates(thread, threads, directory).filter(
    (candidate) => !hidden.has(threadKey(scopeThreadRef(environmentId, candidate.id))),
  );
  const search = query.trim().toLowerCase();
  const visible = choices.filter(
    (candidate) =>
      !search ||
      candidate.title.toLowerCase().includes(search) ||
      candidate.branch?.toLowerCase().includes(search),
  );
  const changed =
    initial.lead?.revision !== current?.revision ||
    (!initial.lead && directory.revision !== initial.revision);
  const available = new Set(choices.map((choice) => choice.id));
  const missing = [...selected].filter((id) => !available.has(id));
  const disabled =
    changed || saving || !goal.trim() || selected.size > LEAD_LINK_LIMIT || missing.length > 0;
  const save = async () => {
    if (disabled) return;
    setSaving(true);
    setFailed(false);
    const result = await write({
      environmentId,
      input: {
        thread: scopeThreadRef(environmentId, id),
        projectId,
        expectedRevision: initial.revision,
        change: {
          type: initial.lead ? "edit" : "promote",
          goal: goal.trim(),
          links: [...selected].map((member) => scopeThreadRef(environmentId, member)),
        },
      },
    });
    if (result._tag === "Failure") {
      setSaving(false);
      setFailed(true);
      return;
    }
    closeEditor();
    if (route?.environmentId === environmentId && route.threadId === id) {
      const target = composer?.current;
      window.requestAnimationFrame(() => {
        if (target && target === composer?.current) target.focusAtEnd();
      });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) closeEditor();
      }}
    >
      <DialogPopup variant="conversation" initialFocus={input} showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>{initial.lead ? gt("Edit Lead") : gt("Promote to Lead")}</DialogTitle>
          <DialogDescription>
            {gt("{thread} in {project} on {host}", { thread: thread.title, project, host })}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <label className="grid gap-1.5 text-sm font-medium">
            {gt("Goal", { $context: "Lead goal" })}
            <Input
              ref={input}
              placeholder={gt("What should this Lead follow?")}
              value={goal}
              onValueChange={setGoal}
              maxLength={LEAD_GOAL_LIMIT}
              disabled={saving}
            />
          </label>
          <fieldset disabled={saving || changed} className="min-w-0 space-y-2">
            <legend className="mb-1 text-sm font-medium">
              {gt("Linked threads ({count})", { count: selected.size })}
            </legend>
            {missing.length > 0 && !changed && (
              <div role="alert" className="flex flex-wrap items-center gap-2 text-xs">
                <span>{gt("Some selected threads are no longer available.")}</span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={saving}
                  onClick={() =>
                    setSelected(new Set([...selected].filter((id) => available.has(id))))
                  }
                >
                  {gt("Remove unavailable threads")}
                </Button>
              </div>
            )}
            {choices.length > 6 || query ? (
              <Input
                type="search"
                size="sm"
                aria-label={gt("Find threads by title or branch")}
                placeholder={gt("Find threads by title or branch")}
                value={query}
                onValueChange={setQuery}
              />
            ) : null}
            <div className="max-h-[32dvh] overflow-y-auto">
              {visible.map((candidate) => {
                const checked = selected.has(candidate.id);
                return (
                  <label
                    key={candidate.id}
                    className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-accent"
                  >
                    <Checkbox
                      checked={checked}
                      disabled={saving || changed || (!checked && selected.size >= LEAD_LINK_LIMIT)}
                      onCheckedChange={(value) =>
                        setSelected((previous) => {
                          const next = new Set(previous);
                          if (value) next.add(candidate.id);
                          else next.delete(candidate.id);
                          return next;
                        })
                      }
                    />
                    <LeadThreadIcon thread={candidate} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{candidate.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {candidate.branch ?? gt("No branch")}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      <LeadStatus thread={candidate} />
                    </span>
                  </label>
                );
              })}
              {!visible.length ? (
                <p className="text-sm text-muted-foreground">
                  {search
                    ? gt("No matching threads")
                    : gt("No other available threads in this project.")}
                </p>
              ) : null}
            </div>
            {older.unloadedCount(threads) > 0 ? (
              <Button
                size="xs"
                variant="outline"
                disabled={older.loading}
                onClick={() => {
                  if (older.failed) older.retry();
                  else
                    older.grow(
                      new Map([[environmentId, (older.pages.get(environmentId) ?? 0) + 1]]),
                    );
                }}
              >
                {older.failed ? gt("Retry loading older threads") : gt("Load older threads")}
              </Button>
            ) : null}
          </fieldset>
          <p className="text-xs text-muted-foreground">
            {gt(
              "Links show work status. They never share messages, start work or grant permissions.",
            )}
          </p>
          {changed || failed ? (
            <p role="alert" className="text-sm text-destructive">
              {changed
                ? gt("Lead details changed. Reopen the editor to review the latest links.")
                : gt("Could not save. Check your connection and selected threads, then try again.")}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button size="pill" variant="inverse" disabled={disabled} onClick={() => void save()}>
            {initial.lead ? gt("Save changes") : gt("Promote to Lead")}
          </Button>
          <Button size="pill" variant="ghost-muted" disabled={saving} onClick={closeEditor}>
            {gt("Cancel")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
