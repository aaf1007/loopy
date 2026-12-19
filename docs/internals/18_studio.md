# Studio and the workflow engine

[Studio](../user/studio.md) saves a project graph as data. Starting a run, editing a file,
asking for an edit, choosing a default and activating an automation are separate actions. Only
an explicit run, a new chat request with an effective workflow or an activated automation can
dispatch that graph.

```mermaid
flowchart TB
    accTitle: From a Studio draft or chat request to a durable run
    accDescr: A draft can be edited manually or through a reviewed suggestion. Manual runs and chat with a selected graph share one snapshot and interpreter. Ordinary messages go directly to the conversation.
    draft["Window draft"] -->|Ask Agent| author["Project text generation"]
    author -->|Review and apply| draft
    draft -->|Save a revision| saved[("Project workflows")]
    chat["User sends a message"] --> choice{"Thread choice or project default"}
    choice -->|None| direct["Ordinary conversation"]
    choice -->|Selected| prepare["Validate graph and permissions"]
    manual["Run from Studio"] --> prepare
    auto["Activated automation"] --> prepare
    saved -->|Root and nested graphs| prepare
    files[("Project files")] -->|Linked guidance| prepare
    prepare -->|Pin input| snapshot[("Run snapshot")]
    snapshot --> interpreter["Studio interpreter"]
    interpreter -->|Journal steps| engine["Workflow engine"]
    script["TypeScript workflow"] --> engine
    engine -->|Start or continue| agent["Agent thread"]
    engine -->|Wait for an answer| person["Human review"]
    agent -->|Result| interpreter
    person -->|Decision and reason| interpreter
    engine -->|Live state| views["Studio, chat and Workflows"]
```

## Draft ownership

The authenticated shell owns each workflow’s local edit and undo history.
A project ID is local to an environment. Keying a draft by thread, display name, path, or sidebar
group could split one project across threads or mix projects on different machines. The window
keeps a draft across navigation and temporary disconnects. Only a live project list can confirm
removal. Reloading or leaving the authenticated shell discards the in-memory state.

The [window library](../../apps/web/src/components/studio/studioLibrary.ts) binds a document to
its environment, project and workflow ID. Acknowledging an earlier edit advances that document’s
base revision even if the user has switched projects. Marking the visible canvas saved instead
could lose an edit in either project.

```mermaid
sequenceDiagram
    accTitle: Editing a saved graph from two clients
    accDescr: The server accepts the first edit at a revision. A stale writer keeps its draft and can create a copy or load the latest graph.
    participant A as Window A
    participant S as Project server
    participant B as Window B
    A->>S: Save graph at revision 3
    S-->>A: Committed revision 4
    B->>S: Save different graph at revision 3
    S-->>B: Conflict
    Note over B: Keep edits and pause autosave
    alt Save as copy
        B->>S: Create with fresh ID
        S-->>B: Committed revision 1
    else Confirm discard
        B->>S: Read original
        S-->>B: Latest graph and revision
    end
```

[Storage](../../apps/server/src/project/StudioStorage.ts) checks project membership, active names
and the expected revision in the same transaction. Retrying after a lost reply reuses the ID and
submitted snapshot. The server can acknowledge an identical committed result without applying
the change twice. Archive and restore use the same revision guard. The revision protects writes
to the current row. It cannot reproduce a past run.

In the [graph format](../../packages/contracts/src/studio.ts), a route uses stable node IDs and an output key.
Renaming an outcome or moving a node must preserve its destination.
A guidance link supplies context and never advances a run. An unfinished graph is a valid draft,
so accepting an edit cannot authorize execution. A new graph format marks data an earlier client
would silently drop on its next save: step settings in format 2, step models in format 3,
automatic triggers in format 4. Storage
refuses a save that declares an older format than the graph or the stored row, so an editor that
removes the last model still declares the format it loaded.

## Linked guidance

The graph owns a relative path and any previous node draft. It never snapshots the linked file.
Opening the source uses the selected project’s workspace root and environment, independent of the
thread that opened Studio. A node’s free-form source label has no filesystem meaning.

Graph and file revisions guard different objects. A graph save, undo or retry must never write a
file. The editor keeps unreviewed changes outside the Files autosave queue and submits a complete
file with the revision from a fresh edit read. On a conflict, even **Keep mine** must check the
revision of the newly displayed comparison. A run pins the resolved contents separately from the
graph so a later file edit cannot change a step that was waiting for review.

## Ask Agent

The [authoring service](../../apps/server/src/project/StudioAgent.ts) resolves the project
and its text generation settings in the owning environment. It returns data through a guarded
RPC. The model cannot set source paths, positions or step models. Step models stay out of the
prompt, and a suggestion that configures a step keeps the model already chosen for it. Linked
files stay behind the separate file review boundary. The request includes the graph because it
may never have been saved.

A model the user chose never falls back. Other text generation swaps an unusable or exhausted
model for another, so Ask Agent asks for the exact model and reports its failure instead. A run
refuses to start when a step names a provider instance that is disabled for the project or no
longer registered.

A follow-up uses the preview as input, but the editor compares the cumulative result to the
original draft. Only that exact draft can accept the proposal. Checking the stored revision
alone would miss unsaved manual edits. A single history entry then follows the usual save
and conflict rules. Conversation and preview are transient. There is no provider thread, run
or background tool that can accept a proposal on behalf of the user.

## Chat and the execution boundary

[Preferences](../../apps/server/src/project/StudioLibrary.ts) belong to the project on the
owning server. An absent thread preference inherits the current project default. An explicit
opt-out must survive later changes to that default. An archived selection stays visible and
blocks the send until the user resolves it. Silently falling back to ordinary chat could bypass
a review the user expects.

[Chat intake](../../apps/server/src/project/StudioChat.ts) resolves the choice when accepting a
user request. Keep this decision outside the common thread dispatcher. Agent steps, scheduled
messages, maintenance commands and provider continuations must not start the graph recursively.
A client cannot directly select the internal dispatch mode that records the user's message
without creating a provider turn. A draft launched into a worktree must finish preparing its
workspace before any step can use it.

A chat command ID identifies the original send across reconnects. Check both the original
receipt and the [pinned input](../../apps/server/src/project/StudioRuns.ts) before consulting
today's preferences. A retry of an ordinary message must remain ordinary. A retry of a Studio
request must find its existing run, including after a change to the thread choice. A pending
review still belongs to that conversation until the run ends.

## Automations

A saved automatic trigger is inert. [Activation](../../apps/server/src/project/StudioAutomations.ts)
is its own row, so a save, import or proposal cannot turn one on, and Ask Agent cannot propose an
automatic trigger. The row pins the workflow revision, the revisions of every reachable linked
workflow and the model. Any save bumps the revision, archive and restore included, so the row stops
matching and fires nothing until someone activates the new revision. A pinned model never falls
back. It lives outside `workflow_triggers` because the engine deletes trigger rows that no
TypeScript definition declares.

Each firing derives its run request ID from the project, workflow and event key (due time, item
URL or delivery ID), so a repeat lands on the run already there. A schedule advances its cursor
after each start, and a crash before that replays into the same run. Issue and pull request
triggers keep the activation time as their cursor because GitHub can list an item after newer
ones: every look offers every item since activation, and only the request ID keeps each to one
run. Pruning `studio_run_inputs` or `workflow_runs` rows would start those items again. That
`auto_` prefix is reserved, so a client cannot claim an automation's run, and the hook token never
reaches the snapshot.

## Replay and review

[Graph analysis](../../packages/shared/src/studio.ts) handles routes and diagnostics for the
editor and server. The server also resolves nested processes, source paths and access rights.
Removing approval nodes must leave an acyclic graph. A loop with a possible exit can still run
forever without a decision. Process references must be acyclic even when they contain approvals.

The [snapshot](../../apps/server/src/project/StudioSnapshot.ts) keeps the original request,
all reachable graph revisions, linked text and launch context. Run lists carry a reference.
Inspecting the graph uses its saved versions and leaves resolved file contents and attachment
context on the server. The selected project owns linked guidance even if an agent works in a
separate checkout. An exported copy carries relative paths and inline instructions, excluding
the replaced draft behind a linked node. Import remaps process references together in one
transaction and leaves the destination's preferences alone.

The [interpreter](../../apps/server/src/workflows/StudioWorkflow.ts) runs as a versioned
definition in the [workflow engine](../../apps/server/src/workflows/WorkflowEngine.ts).
Treat the interpreter's step order and identifiers as a replay contract. A visit number
distinguishes successive visits to the same approval. A position within the pinned graphs
identifies the node and its calling processes even when labels repeat. A change that would
reorder old journal entries needs a compatible interpreter for runs already in progress.

```mermaid
sequenceDiagram
    accTitle: Reviewing a revised plan
    accDescr: The engine records each visit as a new question. Only a response to the latest question can reach implementation.
    participant U as User
    participant S as Studio
    participant E as Workflow engine
    participant A as Agent thread
    U->>S: Send a request with a selected workflow
    S->>E: Start once from the pinned input
    E->>A: Request, planning step and guidance
    A-->>E: Plan
    E-->>U: Review the plan
    U->>E: Revise with feedback
    E->>A: Plan and feedback
    A-->>E: Revised plan
    E-->>U: New review question
    U->>E: Approve this revision
    E->>A: Implementation step and approved plan
    A-->>E: Result
    E-->>U: Completed run
```

The [agent bridge](../../apps/server/src/workflows/WorkflowAgentThreads.ts) receives the brief
for one step. Routing remains on the server. Only an answer to the current question can pass a
human gate. An approval controls the next step. The environment's
[permission controls](../user/permission-modes.md) govern what the current agent can do.
