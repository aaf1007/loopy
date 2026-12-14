# Studio and the workflow engine

[Studio](../user/studio.md) and [Workflows](../user/workflows.md) have separate owners. The
solid paths below exist today. **Dashed paths show a proposed integration.** Sending a chat
message today never reads a Studio draft.

```mermaid
flowchart TB
    accTitle: Studio drafts and server workflows
    accDescr: Studio edits a local draft. The server runs TypeScript workflows. Saving a version and choosing it from chat would connect these systems.
    canvas["Studio canvas"] --> draft["Draft in this window"]
    draft -. "Save" .-> saved["Saved workflow version"]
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
    class canvas,draft,plain,engine,definition,thread,question,chat existing
    class choice,saved,check proposed
```

## Draft ownership

The authenticated shell owns the draft history.
A project ID is local to an environment. Keying a draft by thread, display name, path, or sidebar
group could split one project across threads or mix projects on different machines. The window
keeps a draft across navigation and temporary disconnects. Only a live project list can confirm
removal. Reloading or leaving the authenticated shell discards the in-memory state.

In the graph, a route uses stable node IDs and an output key.
Renaming an outcome or moving a node must preserve its destination.
A guidance link supplies context and never advances a run. An unfinished graph is a valid draft,
so accepting an edit cannot authorize execution.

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
