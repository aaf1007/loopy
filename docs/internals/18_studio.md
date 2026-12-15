# Studio and the workflow engine

[Studio](../user/studio.md) and [Workflows](../user/workflows.md) have separate owners. The
solid paths below exist today. **Dashed paths show a proposed integration.** An ordinary chat
turn never reads a Studio draft. Ask Agent is a separate action inside Studio.

```mermaid
flowchart TB
    accTitle: Studio drafts and server workflows
    accDescr: The server stores Studio graphs separately from executable TypeScript workflows. Ask Agent returns edits for review. Choosing a graph in ordinary chat is a proposed integration.
    canvas["Studio canvas"] --> draft["Draft in this window"]
    draft -->|Ask Agent| model["Project text generation model"]
    model -->|Structured edits| review["Preview in this editor"]
    review -->|Apply if draft unchanged| draft
    draft -->|Name and save| saved[("Project graph in SQLite")]
    draft -->|Link relative path| resource["Skill or instructions node"]
    resource -->|Open file| editor["File editor"]
    editor -->|Review and save against file revision| checkout[("Project workspace")]
    chat["New chat request"] -->|Today| plain["Ordinary chat turn"]
    chat -.-> choice{"Thread choice"}
    choice -. "No workflow" .-> plain
    choice -. "Default or override" .-> check["Validate on the server"]
    saved -.-> check
    check -. "Pin version and start" .-> engine["Workflow engine"]
    definition["TypeScript workflow"] --> engine
    engine -->|Agent step| thread["Start or continue a thread"]
    engine -->|Approval| question["Wait for a human answer"]

    classDef existing fill:#eef4ff,stroke:#6793db,color:#193c71
    classDef proposed fill:#f5efff,stroke:#9167ca,color:#54238a,stroke-dasharray:5 3
    class canvas,draft,model,review,saved,plain,engine,definition,thread,question,chat existing
    class choice,check proposed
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
so accepting an edit cannot authorize execution.

## Linked guidance

The graph owns a relative path and any previous node draft. It never snapshots the linked file.
Opening the source uses the selected project’s workspace root and environment, independent of the
thread that opened Studio. A node’s free-form source label has no filesystem meaning.

Graph and file revisions guard different objects. A graph save, undo or retry must never write a
file. The editor keeps unreviewed changes outside the Files autosave queue and submits a complete
file with the revision from a fresh edit read. On a conflict, even **Keep mine** must check the
revision of the newly displayed comparison. A future run that needs reproducible guidance must
pin its resolved contents separately from the graph.

## Ask Agent

The [authoring service](../../apps/server/src/project/StudioAgent.ts) resolves the project
and its text generation settings in the owning environment. It returns data through a guarded
RPC. The model cannot set source paths or positions. Linked files stay behind the separate file
review boundary. The request includes the graph because it may never have been saved.

A follow-up uses the preview as input, but the editor compares the cumulative result to the
original draft. Only that exact draft can accept the proposal. Checking the stored revision
alone would miss unsaved manual edits. A single history entry then follows the usual save
and conflict rules. Conversation and preview are transient. There is no provider thread, run
or background tool that can accept a proposal on behalf of the user.

## Proposed handoff from chat

Store the thread's choice separately from the project's default. Otherwise clearing an override
and explicitly opting out become indistinguishable.

| Thread choice       | What happens on the next request                                              |
| ------------------- | ----------------------------------------------------------------------------- |
| Use project default | Clear the override. Use the current default, or ordinary chat if none is set. |
| Choose a workflow   | Use the named workflow for this thread only.                                  |
| No workflow         | Use ordinary chat even if the project default changes.                        |

If a selected workflow becomes unavailable, ask the user to choose again so an expected review
step cannot silently disappear.

Resolve the choice when starting a run and pin the workflow version for its lifetime. Later edits
or default changes apply to new runs. The owning server must validate the graph, workspace and
permissions before dispatch. A Studio draft is data and must never be evaluated as TypeScript.

The existing [agent bridge](../../apps/server/src/workflows/WorkflowAgentThreads.ts) can start
a thread or continue one. A graph interpreter would build each agent step's prompt from the request,
that node's instructions, attached guidance, relevant prior results and expected output.
Continuing a thread also retains its conversation. Use a fresh thread when a step needs isolation.

The [workflow engine](../../apps/server/src/workflows/WorkflowEngine.ts) can
[wait for a person's answer](../../apps/server/src/workflows/workflowAgent.ts). Only that
answer should select an approval route. Each visit to a review loop needs a distinct step
identity so an earlier answer cannot approve a revision. An approval gates the
**next** step. Restricting what the **current** agent can change requires the environment's
[permission controls](../user/permission-modes.md).

## Example of a proposed run

For “Add a CSV export,” a planning step could ask for a list of columns and a test plan. Loopy
would show that result for review. **Revise** would send the plan and feedback back for another
pass. **Approve** would let the engine dispatch the implementation step with a brief like this.

> Add a CSV export. Follow the approved plan for the visible columns in their current order.
> Use the attached testing guidance to cover commas, quotes and empty cells. Return the files
> changed and test results.

The engine would keep the routing rules and approval record. Each agent would return its result
to the engine, which would use the pinned graph to determine the next step.
