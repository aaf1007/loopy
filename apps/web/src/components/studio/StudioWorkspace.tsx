import { useAtomValue } from "@effect/atom-react";
import type { ScopedProjectRef, StudioSummary } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  EllipsisIcon,
  PenIcon,
  PlusIcon,
  WorkflowIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useStudioModels } from "./StudioModels";
import { useStudioSession } from "./StudioSession";
import { StudioRunActions } from "./StudioRun";
import { StudioExchange } from "./StudioExchange";
import { StudioEditor } from "./StudioEditor";
import { StudioLibrary, dirty } from "./studioLibrary";

type Props = {
  project: ScopedProjectRef;
  cwd: string;
  destination: string;
  live: boolean;
  workflow: string | undefined;
  header: ReactNode;
};
type Action =
  | { kind: "save" | "duplicate" | "copy" | "rename" | "new" | "replace" | "latest" | "leave" }
  | { kind: "archive" | "restore"; item: StudioSummary };

function useLibrary(project: ScopedProjectRef) {
  const { environmentId, projectId } = project;
  const list = useAtomCommand(serverEnvironment.studioList, { reportFailure: false });
  const get = useAtomCommand(serverEnvironment.studioGet, { reportFailure: false });
  const write = useAtomCommand(serverEnvironment.studioWrite, { reportFailure: false });
  return useStudioSession(
    project,
    () =>
      new StudioLibrary(projectId, {
        async list(after) {
          const r = await list({
            environmentId,
            input: { projectId, ...(after ? { after } : {}) },
          });
          return r._tag === "Success" ? r.value : null;
        },
        async get(id) {
          const r = await get({ environmentId, input: { projectId, id } });
          return r._tag === "Success" ? r.value : undefined;
        },
        async write(input) {
          const r = await write({ environmentId, input });
          return r._tag === "Success" ? r.value : null;
        },
      }),
  );
}
export function StudioWorkspace({ project, cwd, destination, live, workflow, header }: Props) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, projectId } = project;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const storage = config?.environment.capabilities.studioStorage === true;
  const writable = useAtomValue(serverEnvironment.studioWrite.permissionAtom(environmentId));
  const canAsk = useAtomValue(serverEnvironment.studioAsk.permissionAtom(environmentId));
  const askStudio = useAtomCommand(serverEnvironment.studioAsk, { reportFailure: false });
  const models = useStudioModels(environmentId, projectId);
  const { book, state } = useLibrary(project);
  const [picker, setPicker] = useState(false);
  const [archived, setArchived] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef<string | null | undefined>(undefined);
  const hasActive = state.items?.some((s) => !s.archived);
  const legacy = live && !!config && !storage;
  const selected = workflow ?? state.last;
  const id = selected === undefined ? (legacy || hasActive === false ? "" : null) : selected;
  const doc = id !== null ? state.docs.get(id) : undefined;
  const summary = doc?.summary;
  const issue = doc?.issue;
  const online = storage && live;
  const canSave = online && writable;
  const changed = !!doc && dirty(doc);
  const conflict = issue === "conflict";
  const remoteArchived = conflict && state.items?.find((s) => s.id === id)?.archived;
  const untitledDraft = state.docs.get("");
  const unsaved =
    !!untitledDraft &&
    (dirty(untitledDraft) ||
      !!untitledDraft.history.past.length ||
      !!untitledDraft.history.future.length ||
      state.creations.has(""));
  const library = gt("Studio workflows");
  const untitled = gt("Untitled");
  const unavailable = gt("Workflow unavailable");
  const retry = gt("Retry");
  const save = gt("Save");
  const refresh = useStableCallback(() => {
    if (online) void book.refresh(id);
  });
  const open = useStableCallback((next: string | null, replace: boolean = false) => {
    book.remember(next);
    setPicker(false);
    setAction(null);
    setArchived(false);
    void navigate({
      to: "/studio",
      search: { env: environmentId, project: projectId, workflow: next || undefined },
      replace,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Recheck the selected server revision when returning to Studio or reconnecting.
  useEffect(() => {
    current.current = id;
    if (online) refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    const flush = () => {
      if (id) void book.flush(id);
    };
    window.addEventListener("blur", flush);
    return () => {
      current.current = undefined;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("blur", flush);
      flush();
    };
  }, [book, id, online, refresh]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Record explicit links and restore the last named selection to the address bar.
  useEffect(() => {
    if (id !== null && doc) {
      book.remember(id);
      if (id && !workflow) open(id, true);
    }
  }, [book, id, doc, workflow, open]);
  function ask(next: Action) {
    setError("");
    setName(
      next.kind === "restore"
        ? next.item.name
        : next.kind === "rename"
          ? (summary?.name ?? "")
          : (state.creations.get(next.kind === "save" || next.kind === "new" ? "" : (id ?? ""))
              ?.name ?? ""),
    );
    setPicker(false);
    setAction(next);
  }
  function start() {
    if (unsaved) ask({ kind: "replace" });
    else {
      book.discard("");
      open("");
    }
  }
  function saveNow() {
    if (!canSave || !doc || conflict || busy) return;
    if (!id) ask({ kind: "save" });
    else if (issue) void book.retry(id);
    else void book.flush(id);
  }
  const shortcut = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s" && !action && !picker) {
      event.preventDefault();
      saveNow();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Save belongs to the open Studio route even when keyboard focus is on the canvas.
  useEffect(() => {
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [shortcut]);
  function title(kind: Action["kind"] | undefined) {
    switch (kind) {
      case "rename":
        return gt("Rename");
      case "duplicate":
        return gt("Duplicate");
      case "copy":
        return gt("Save as copy");
      case "archive":
        return gt("Archive");
      case "restore":
        return gt("Restore");
      case "replace":
        return gt("Save the untitled workflow?");
      case "latest":
      case "leave":
        return gt("Discard local changes?");
      default:
        return gt("Save workflow");
    }
  }
  const actionTitle = title(action?.kind);
  const needsName =
    action && ["rename", "duplicate", "copy", "save", "new", "restore"].includes(action.kind);
  const source = action?.kind === "save" || action?.kind === "new" ? "" : (id ?? "");
  const uncertain =
    action && ["save", "new", "copy", "duplicate"].includes(action.kind)
      ? state.creations.get(source)?.name
      : undefined;
  function confirm() {
    if (!action || busy || action.kind === "replace" || (needsName && !name.trim())) return;
    if (action.kind === "leave" && id) {
      book.discard(id);
      open(null);
      return;
    }
    setBusy(true);
    setError("");
    void submit(action).finally(() => setBusy(false));
  }
  async function submit(action: Action) {
    if (action.kind === "latest") {
      await book.refresh(id, true);
      if (book.error) setError(unavailable);
      else setAction(null);
      return;
    }
    const result =
      action.kind === "archive" || action.kind === "restore"
        ? await book.archive(action.item, name || action.item.name)
        : action.kind === "rename" && id
          ? await book.save(id, name)
          : await book.create(source, name);
    if (current.current !== id) return;
    if (result.status === "saved") {
      if (action.kind === "new") open("");
      else if (action.kind === "archive") open(null, true);
      else open(result.summary.id, action.kind === "save" || action.kind === "rename");
    } else if (result.status === "nameTaken")
      setError(gt("That name is already in use in this project."));
    else if (result.status === "failed")
      setError(gt("No save confirmation. Retry when connected."));
    else if (result.status === "invalid") setError(gt("Check the workflow size and connections."));
    else {
      setError(gt("This workflow changed elsewhere. Reopen it to continue."));
      refresh();
    }
  }
  const list = (
    <WorkflowList
      state={state}
      writable={writable}
      online={online}
      unsaved={unsaved}
      archived={archived}
      setArchived={setArchived}
      start={start}
      open={open}
      ask={ask}
    />
  );
  const offline = !live || state.error;
  const acknowledged = !!id && !!doc && !changed && (writable || !live) && !legacy;
  function saveState() {
    if (legacy) return gt("Session draft · Lost on reload");
    if (!writable && live) return gt("Read only");
    if (!id) return gt("Unsaved · This window only");
    if (issue || (offline && changed)) return gt("Not saved");
    if (doc?.busy) return gt("Saving…");
    return gt("Pending changes");
  }
  return (
    <>
      <WorkspacePageHeader electron={isElectron} className="gap-1 border-b">
        {header}
        {storage && (
          <Button
            size="sm"
            variant="ghost"
            className="min-w-0 shrink"
            onClick={() => {
              setArchived(false);
              setPicker(true);
              refresh();
            }}
          >
            <span className="truncate">{summary?.name ?? (id === "" ? untitled : library)}</span>
            <ChevronDownIcon />
          </Button>
        )}
        {acknowledged && (
          <span
            role="status"
            className="sr-only shrink-0 items-center gap-1 text-xs text-muted-foreground sm:not-sr-only sm:flex"
          >
            <CheckIcon className="size-3.5 text-success-foreground" />
            <span className="sr-only sm:not-sr-only">{gt("Saved")}</span>
          </span>
        )}
        {config?.environment.capabilities.studioChoices && live && (
          <StudioExchange
            project={project}
            summary={summary}
            disabled={changed || busy || !!doc?.busy}
            enabled={config.settings.workflowsEnabled}
            open={open}
          />
        )}
        {summary && config?.environment.capabilities.studioRuns && (
          <StudioRunActions
            project={project}
            summary={summary}
            disabled={changed || !live || busy}
            enabled={config.settings.workflowsEnabled}
          />
        )}
        {summary && writable && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  className={config?.environment.capabilities.studioRuns ? undefined : "ml-auto"}
                  size="icon-sm"
                  variant="ghost"
                  aria-label={gt("Workflow actions")}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem disabled={!canSave || changed} onClick={() => ask({ kind: "rename" })}>
                <PenIcon />
                {gt("Rename")}
              </MenuItem>
              <MenuItem disabled={!canSave || changed} onClick={() => ask({ kind: "duplicate" })}>
                <CopyIcon />
                {gt("Duplicate")}
              </MenuItem>
              <MenuItem
                disabled={!canSave || changed}
                onClick={() => ask({ kind: "archive", item: summary })}
              >
                <ArchiveIcon />
                {gt("Archive")}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
      </WorkspacePageHeader>
      {(offline || issue) && (
        <div
          className="flex flex-wrap items-center gap-2 border-b bg-muted px-3 py-2 text-xs"
          role="alert"
        >
          <span>
            {conflict
              ? remoteArchived
                ? gt("Archived on another device.")
                : gt("This workflow changed elsewhere.")
              : issue === "invalid"
                ? gt("Check the workflow size and connections.")
                : !live
                  ? gt("Offline")
                  : issue
                    ? gt("No save confirmation. Retry when connected.")
                    : unavailable}
          </span>
          {conflict ? (
            <>
              <Button size="xs" disabled={!canSave} onClick={() => ask({ kind: "copy" })}>
                {gt("Save as copy")}
              </Button>
              <Button
                size="xs"
                variant="outline"
                disabled={!online}
                onClick={() => ask({ kind: remoteArchived ? "leave" : "latest" })}
              >
                {remoteArchived ? library : gt("Load latest")}
              </Button>
            </>
          ) : (
            <Button
              size="xs"
              variant="outline"
              disabled={!online}
              onClick={() => (issue && id ? void book.retry(id) : refresh())}
            >
              {retry}
            </Button>
          )}
        </div>
      )}
      {doc && id !== null ? (
        <div
          className="flex min-h-0 flex-1 flex-col"
          onBlur={(event) => {
            if (id && event.target.matches("input,textarea")) void book.flush(id);
          }}
        >
          <StudioEditor
            key={id}
            processes={
              config?.environment.capabilities.studioRules
                ? { items: state.items ?? [], current: id, open }
                : undefined
            }
            models={config?.environment.capabilities.studioModels ? models : undefined}
            history={doc.history}
            ask={
              canAsk && config?.environment.capabilities.studioAgent
                ? async (input, signal) => {
                    const result = await askStudio(
                      { environmentId, input: { ...input, projectId } },
                      { signal },
                    );
                    return result._tag === "Success" ? result.value : null;
                  }
                : undefined
            }
            source={{
              environmentId,
              cwd,
              destination,
              live,
              supported: config?.environment.capabilities.studioSources === true,
            }}
            write={(history) => book.edit(id, history)}
            readOnly={busy || (live && !writable) || (!!id && legacy)}
            status={
              !acknowledged && (
                <div className="ml-auto flex items-center gap-2 pl-2">
                  <span role="status" className="text-xs text-muted-foreground">
                    {saveState()}
                  </span>
                  {storage && writable && !conflict && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canSave || !!doc.busy || (!!id && !changed)}
                      onClick={saveNow}
                    >
                      {save}
                    </Button>
                  )}
                </div>
              )
            }
          />
        </div>
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-lg flex-col gap-4 overflow-y-auto p-6">
          {!state.items && !legacy && !offline ? (
            <p>{gt("Loading…")}</p>
          ) : (
            <>
              {id && <p role="alert">{unavailable}</p>}
              <h2 className="font-medium">{library}</h2>
              {list}
            </>
          )}
        </div>
      )}
      <Dialog open={picker} onOpenChange={setPicker}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{library}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {list}
            <Button
              className="mt-2 sm:hidden"
              variant="ghost"
              onClick={() => void navigate({ to: "/studio", search: { choose: true } })}
            >
              {gt("Switch project")}
            </Button>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
      <Dialog
        open={!!action}
        onOpenChange={(value) => {
          if (!value && !busy) setAction(null);
        }}
      >
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{actionTitle}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                confirm();
              }}
            >
              {needsName && (
                <label className="grid gap-2 text-sm">
                  {gt("Workflow name")}
                  <Input
                    autoFocus
                    maxLength={120}
                    value={name}
                    disabled={busy || !!uncertain}
                    onChange={(event) => {
                      setName(event.target.value);
                      setError("");
                    }}
                  />
                </label>
              )}
              {action?.kind === "archive" && (
                <p className="wrap-anywhere text-sm">{action.item.name}</p>
              )}
              {action && ["save", "new", "duplicate", "copy"].includes(action.kind) && (
                <p className="text-sm text-muted-foreground">
                  {gt("Other authorized clients can open this workflow in {destination}.", {
                    destination,
                  })}
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setAction(null)}
                >
                  {gt("Cancel")}
                </Button>
                {action?.kind === "replace" ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost-destructive"
                      onClick={() => {
                        book.discard("");
                        open("");
                      }}
                    >
                      {gt("Discard")}
                    </Button>
                    <Button type="button" disabled={!canSave} onClick={() => ask({ kind: "new" })}>
                      {save}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="submit"
                    disabled={
                      busy ||
                      (!!needsName && !name.trim()) ||
                      (action?.kind !== "leave" && !canSave)
                    }
                  >
                    {busy
                      ? gt("Saving…")
                      : uncertain
                        ? retry
                        : needsName && action?.kind !== "restore"
                          ? save
                          : action?.kind === "latest" || action?.kind === "leave"
                            ? gt("Discard")
                            : actionTitle}
                  </Button>
                )}
              </div>
            </form>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function WorkflowList({
  state,
  writable,
  online,
  unsaved,
  archived,
  setArchived,
  start,
  open,
  ask,
}: {
  state: ReturnType<StudioLibrary["snapshot"]>;
  writable: boolean;
  online: boolean;
  unsaved: boolean;
  archived: boolean;
  setArchived: (archived: boolean) => void;
  start: () => void;
  open: (id: string) => void;
  ask: (action: Action) => void;
}) {
  const gt = useGT();
  const items = state.items?.filter((s) => s.archived === archived);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="sm"
          variant={!archived ? "secondary" : "ghost"}
          onClick={() => setArchived(false)}
        >
          {gt("Active")}
        </Button>
        <Button
          size="sm"
          variant={archived ? "secondary" : "ghost"}
          onClick={() => setArchived(true)}
        >
          {gt("Archived")}
        </Button>
        {writable && (
          <Button className="ml-auto" size="sm" onClick={start}>
            <PlusIcon />
            {gt("New")}
          </Button>
        )}
      </div>
      {!archived && unsaved && (
        <Button variant="outline" onClick={() => open("")}>
          {gt("Untitled")}
        </Button>
      )}
      {items?.map((item) => (
        <div key={item.id} className="flex min-w-0 items-center gap-2 rounded-lg border p-1">
          {archived && !state.docs.get(item.id)?.issue ? (
            <>
              <span className="min-w-0 flex-1 truncate px-2 text-sm">{item.name}</span>
              {writable && (
                <Button
                  disabled={!online}
                  size="sm"
                  variant="outline"
                  onClick={() => ask({ kind: "restore", item })}
                >
                  {gt("Restore")}
                </Button>
              )}
            </>
          ) : (
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-2 text-left text-sm hover:bg-accent"
              onClick={() => open(item.id)}
            >
              <WorkflowIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{item.name}</span>
              {state.docs.get(item.id)?.issue && (
                <span className="ml-auto text-xs text-muted-foreground">{gt("Not saved")}</span>
              )}
            </button>
          )}
        </div>
      ))}
      {!items?.length && (
        <p className="py-5 text-center text-sm text-muted-foreground">
          {archived ? gt("No archived workflows") : gt("No saved workflows")}
        </p>
      )}
    </div>
  );
}
