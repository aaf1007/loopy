import { useState, type FormEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  FolderGit2,
  GitBranch,
  MessageCircle,
  RefreshCw,
} from "lucide-react";
import type { BrowseResult, Proposal, Snapshot } from "../domain.ts";
import { namedProject } from "../handoff.ts";
import type { Model } from "../t3/thread.ts";
import { Avatar } from "./Avatar.tsx";
import { availableModel, ModelPicker } from "./ModelPicker.tsx";
import { clock, errorMessage, IconButton, run, value } from "./shared.tsx";

export function Tasks({
  state,
  owner,
  chatId,
  proposalId,
  mode,
  draft,
  close,
  done,
}: {
  state: Snapshot;
  owner: string;
  chatId?: string;
  proposalId?: string;
  mode: "launch" | "attach";
  draft?: Partial<Proposal>;
  close: () => void;
  done: () => void;
}) {
  const { projects, providers, host } = state;
  const bot = state.local.bots.find((item) => item.id === owner)!;
  const [chosen, setProject] = useState<string>();
  const projectId =
    chosen ??
    namedProject(draft?.message ?? "", projects)?.id ??
    (projects.length === 1 ? projects[0]!.id : "");
  const [title, setTitle] = useState(draft?.title ?? "");
  const [message, setMessage] = useState(draft?.message ?? "");
  const [model, setModel] = useState<Model | undefined>(() => {
    const saved = bot.codingModel;
    return saved && saved.environmentId === host.environmentId
      ? { instanceId: saved.instanceId, model: saved.model }
      : undefined;
  });
  const [share, setShare] = useState(false);
  const [base, setBase] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<BrowseResult>();
  const project = projects.find((item) => item.id === projectId);
  const environmentId = host.environmentId!;
  const connected = host.state === "connected";
  const ready = connected && !busy && !!project;
  const validModel = availableModel(providers, model);
  const canLaunch = ready && !!host.canWrite && !!message.trim() && validModel;
  const selection = model ?? project?.defaultModelSelection;
  const modelName =
    providers
      .find((provider) => provider.providerInstanceId === selection?.instanceId)
      ?.models.find((item) => item.id === selection?.model)?.label ??
    selection?.model ??
    "T3 default";
  const folder = project && (
    <div className="detail">
      <FolderGit2 />
      <span className="workspace-path">{project.workspaceRoot}</span>
    </div>
  );
  const placeholder = message.trim().split("\n")[0]!.slice(0, 68);
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  function search(cursor = 0) {
    if (!ready) return;
    void act(async () => {
      const rows = value(
        await window.loopy.browse({ projectId, environmentId, title: query, cursor }),
      );
      setResult(cursor === 0 ? rows : { ...rows, threads: [...result!.threads, ...rows.threads] });
    });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === "attach") return search();
    if (!canLaunch) return;
    void act(async () => {
      await run({
        type: "launch",
        botId: owner,
        chatId,
        proposalId,
        environmentId,
        task: {
          title: title.trim() || placeholder,
          message,
          projectId,
          workspace: share ? "root" : "worktree",
          ...(!share && base.trim() ? { baseRef: base.trim() } : {}),
          ...(model ? { model } : {}),
        },
      });
      done();
    });
  }
  return (
    <form
      className="stack"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (
          mode === "launch" &&
          event.target instanceof HTMLInputElement &&
          event.key === "Enter" &&
          !event.nativeEvent.isComposing
        )
          event.preventDefault();
      }}
    >
      <div className="task-owner">
        <Avatar face={bot.avatar} size={20} />
        <span className="truncate">
          {bot.name} · {host.label || "T3 Code"}
        </span>
      </div>
      {!connected && <p role="alert">Waiting for T3 to reconnect. Your changes are still here.</p>}
      <div className="field">
        <div className="between">
          <label htmlFor="project">T3 project</label>
          <IconButton
            title="Refresh projects"
            disabled={busy}
            onClick={() => void act(() => run({ type: "catalog" }))}
          >
            <RefreshCw />
          </IconButton>
        </div>
        <select
          id="project"
          required
          disabled={busy}
          value={projectId}
          onChange={(event) => {
            setProject(event.target.value);
            setResult(undefined);
            setShare(false);
            setBase("");
            setError("");
          }}
        >
          <option value="" disabled>
            Choose a project
          </option>
          {projects.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
              {projects.some((other) => other.id !== item.id && other.title === item.title)
                ? " · " + item.workspaceRoot
                : ""}
            </option>
          ))}
        </select>
        {connected && !projects.length && (
          <p className="hint">Add a project in T3 Code, then refresh this list.</p>
        )}
        {mode === "attach" && folder}
      </div>
      {mode === "attach" ? (
        <>
          <div className="search-row">
            <input
              placeholder="Filter by title"
              aria-label="Filter by title"
              value={query}
              disabled={busy}
              onChange={(event) => {
                setQuery(event.target.value);
                setResult(undefined);
              }}
            />
            <button className="secondary" disabled={!ready}>
              {busy ? "Loading…" : "Find threads"}
            </button>
          </div>
          {result && (
            <div className="thread-results">
              {result.threads.length === 0 && (
                <p className="hint">No matching threads in this project.</p>
              )}
              {result.threads.map((thread) => {
                const existing = state.local.links.find(
                  (item) =>
                    item.threadId === thread.threadId && item.environmentId === environmentId,
                );
                return (
                  <button
                    className="thread-result"
                    key={thread.threadId}
                    disabled={busy}
                    type="button"
                    onClick={() => {
                      void act(async () => {
                        await run(
                          existing
                            ? { type: "choose", botId: existing.botId, linkId: existing.id }
                            : {
                                type: "attach",
                                botId: owner,
                                chatId,
                                environmentId,
                                projectId,
                                threadId: thread.threadId,
                              },
                        );
                        done();
                      });
                    }}
                  >
                    <MessageCircle />
                    <span className="truncate">
                      {thread.title}
                      <small>
                        {existing ? "Already linked · " : ""}
                        {thread.model} · {clock(thread.updatedAt)}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                );
              })}
              {result.nextCursor != null && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => search(result.nextCursor!)}
                >
                  Load more
                </button>
              )}
            </div>
          )}
          <p className="hint">
            Linking lets you read the same conversation here. It won’t start a new run.
          </p>
        </>
      ) : (
        <>
          <label className="field">
            Title
            <input
              placeholder={placeholder || "From the first line of your task"}
              maxLength={180}
              value={title}
              disabled={busy}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="field">
            Instructions
            <textarea
              rows={4}
              maxLength={120000}
              value={message}
              disabled={busy}
              required
              data-focus
              placeholder="What should the coding agent do?"
              onChange={(event) => setMessage(event.target.value)}
            />
          </label>
          <details className="task-options" open={!validModel || undefined}>
            <summary aria-label="Model and workspace">
              {share ? <FolderGit2 /> : <GitBranch />}
              <span className="truncate">
                {share ? "Project folder" : "New worktree"} · {modelName}
              </span>
              <ChevronDown />
            </summary>
            <div className="stack">
              {folder}
              <ModelPicker
                label="Coding model"
                providers={providers}
                selected={model}
                change={setModel}
                defaultName={project?.defaultModelSelection?.model}
                disabled={busy || !connected}
              />
              <div className="workspace">
                <div className="segments">
                  <button
                    type="button"
                    aria-pressed={!share}
                    disabled={busy}
                    onClick={() => setShare(false)}
                  >
                    <GitBranch />
                    New worktree
                  </button>
                  <button
                    type="button"
                    aria-pressed={share}
                    disabled={busy}
                    onClick={() => setShare(true)}
                  >
                    <FolderGit2 />
                    Project folder
                  </button>
                </div>
                {share ? (
                  <p className="caution">
                    This shares files with your current checkout, including uncommitted edits.
                  </p>
                ) : (
                  <details>
                    <summary>Base branch · {base.trim() || "T3 default"}</summary>
                    <input
                      aria-label="Base branch"
                      value={base}
                      disabled={busy}
                      maxLength={300}
                      onChange={(event) => setBase(event.target.value)}
                      placeholder="Optional branch or ref"
                    />
                  </details>
                )}
              </div>
            </div>
          </details>
          <p className="hint">
            T3 receives only the title and instructions. This supervised task may use provider
            credits.
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        {mode === "launch" && (
          <button className="primary" disabled={!canLaunch}>
            {busy ? "Starting…" : "Start in T3"}
          </button>
        )}
      </div>
    </form>
  );
}
