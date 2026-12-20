# Build and run a visual workflow

The workflow editor gives you a blank canvas for deciding how work should move between agents,
where you want to review it, and which instructions each step needs. You choose the steps and
their order.

**Choose Save and give your workflow a name to keep it.** Until then, it stays in this window.
You can switch threads or projects and come back to your draft. Closing or reloading the window
or signing out clears unsaved work.

## Open your project's canvas

On web or desktop, open **Workflows** from the sidebar or choose **Open workflows** in the command
palette. **My workflows** lists the saved workflows of every project on your connected machines.
Search by name, or narrow the list to one machine or project. Choose a workflow to open it on the
canvas, or choose **New workflow** and pick the project it belongs to. To start from one project,
right-click it in the sidebar and choose **Open workflows**.

A new project opens a blank canvas. If you already have workflows, choose one from the library.
The editor remembers the last one you opened for each project in this window. Use the workflow name
beside the project to switch workflows. Choose **New** to start from a blank canvas, a description
for Ask Agent or a template. **Write in TypeScript** under **Advanced** opens the server's
[workflow files](workflows.md) instead.

## Try a review before any work starts

1. Choose **New**, then **Use a template** and **Review first**. Check the steps, give the copy a
   name, and choose **Create workflow**. You can edit every step or start from a blank canvas
   instead.
2. Turn on **Settings → Labs → Workflows** on the server that owns this project. You can design
   and save workflows with this setting off.
3. Choose **Run workflow**, describe the task, and start the run. For a first try, ask for a
   summary of the project's README.
4. At **Start the work?**, choose **Decline**. The run takes the stop branch without starting an
   agent. Start a second run and choose **Proceed** to see the agent's answer.

Saving a workflow keeps it in the library. To use it automatically for new requests, choose it
[in chat](#choose-a-workflow-for-chat) or set a project default.

## Run a workflow across a profile

In **My workflows**, choose **Run across a profile** next to a saved workflow. Choose a profile
to preview its projects. Copies on different machines appear separately. Check the host and
folder for each one, remove any you want to leave out, and describe the task once. Starting
the batch creates one run per checked destination. Changing the profile later never adds a run.

The workflow stays on its original server. Local projects use their own models and guidance
files. For another machine, connect it in this window and
[link it from the workflow server](remote-access.md#link-another-environment) with permission
to run agents. Enable Workflows and Linked environments on both servers. Linked agent steps
use the destination’s default model. The preview skips projects where a step requires another
model or a guidance file on a linked machine.

Open **Runs** on the workflow server and expand the batch to switch destinations. **Stop** cancels
the selected run. **Retry this project** resumes a paused step or starts a new attempt for that
failed project. It leaves the other projects alone.

## Build with Ask Agent

Choose **Ask Agent** on the canvas, or open a node and choose **Ask about this node**. To start
a workflow this way, choose **New**, then **Describe with AI**. Your description goes to Ask
Agent on a blank canvas. Describe your process in your own words. For example:

> Draft a specification. Ask for my approval before implementation. Send revisions back to
> the author, then run tests after implementation.

The editor previews the proposed workflow. Expand an entry under **Proposed changes** to read
the edits. **View original** shows the current canvas. You can ask for another change before
accepting, such as “Add a test plan to the specification.” Select a node in the preview to
focus the next question. The agent can still suggest changes elsewhere in the workflow.

You can ask for rules, such as “After each decision, record a note” or “Use a separate thread for
the reviewer.” To reuse a saved workflow, include its exact name in the request. The editor checks
the name against this project's active workflows before offering the change.

- **Apply changes** adds the proposal to the canvas as one edit. **Undo** reverses it.
  As with manual edits, named workflows autosave. Give a new workflow a name to keep it.
- **Discard** drops the proposal. Closing the panel keeps the conversation while this editor
  stays open. If you change the canvas, ask again before applying an older suggestion.

Ask Agent answers with the project's text generation model. To ask another model, choose it
beside **Send**. The editor keeps that choice while the editor stays open. If the chosen model can't
answer, Ask Agent says so instead of switching to a different model. The editor sends the workflow,
including draft text and linked paths, the selected node and recent messages. It does not attach
the contents of linked files. Use **Open file** to edit those separately. Chat history is not
saved with the workflow.
Ask Agent requires a connected server that supports it and permission to edit workflows.

## Sketch a review loop

Suppose you want to review a plan before an agent implements it. This is one example you can
build from scratch.

```mermaid
flowchart TB
    accTitle: A plan with a review loop
    accDescr: Approval leads to implementation. Revisions return for review. The testing skill guides implementation.
    draft["Draft plan"] --> review{"Review plan"}
    review -->|Approve| build["Implement"]
    review -->|Revise| revise["Revise plan"]
    revise --> review
    tests["Skill · Testing"] -. Guidance .-> build
```

1. Choose **Add node → Agent**. Name it **Draft plan** and describe what the plan should cover.
2. Add an **Approval** named **Review plan** and two more agents named **Implement** and
   **Revise plan**.
3. Select **Draft plan**. Under **Connections**, set **Next step** to **Review plan**. You can
   also drag from the bottom of one step to the top of another.
4. Select **Review plan**. Route **Approve** to **Implement** and **Revise** to **Revise plan**.
   Connect **Revise plan** back to **Review plan** so you can review the changes again.
5. Add a **Skill** named **Testing**, write the testing guidance, and choose **Implement** as
   its target. This attaches the guidance to the implementation step.

A **solid arrow** shows a possible next step. A **dashed arrow** supplies guidance to an agent
or process. You can attach the same skill or instructions to several steps. Moving a node changes
the layout. To change the order, edit the connections.

Select a connection and choose **Disconnect** to keep both nodes. **Undo** restores a removed
node with its connections. You can also undo **Reset draft** while the window stays open.

## Decide how each step works

Select a node to edit it. Choose **Check workflow** to find missing connections or instructions
before you run it. You can save unfinished work and come back to these checks later.

- **Trigger** chooses when a path starts. A single starting step needs no trigger. Use separate
  triggers for **Run manually**, **Send from chat** and **Called by a process** if they should
  take different paths. Each event needs one unambiguous starting point. **Also start
  automatically** adds a schedule, a new GitHub issue or pull request, or a webhook request. A
  workflow can have one; see [Start a workflow automatically](#start-a-workflow-automatically).
- **Agent** sends the request, step instructions, attached guidance and relevant results to an
  agent. **Continue the conversation** keeps the current context. **Separate agent thread** gives
  a reviewer their own conversation and passes their answer to the next step. **Model** picks the
  model for this step. With **Default model**, the step uses the conversation's model, or the
  project default when you run manually. A step with its own model that continues the
  conversation switches the conversation to that model, and a later step on **Default model**
  switches it back. If a step's model is turned off or missing, the run won't start until you
  enable its provider or choose another model.
- **Process** runs the steps you write on the node or calls another saved workflow in this project.
  Choose it under **Run process**. Use **Open linked workflow** to edit the original. A nested
  workflow returns to the calling process when it finishes its path. Avoid circular links.
- **Condition** follows one of two paths using a text comparison. For example, compare **Original
  request** with **Contains** and enter `mobile` to route mobile work to a separate reviewer.
  Comparisons ignore capitalization and surrounding spaces.
- **Approval** waits for a person to pick an outcome. Add a reason to tell the next agent what to
  change. Both outcomes need a destination. Every loop needs a fresh approval on each pass.
- **Validation** checks a text rule or asks an agent to verify the work. A failed check stops
  the run. Use a condition if you want to route a failed check to another step yourself.
- **Hook** records a note or asks an agent to do something. Connect it like a step for **When
  reached**. For an event such as **After a decision**, leave the hook disconnected and select
  the event. Use **Run if** to narrow it to a particular outcome. Hooks apply within that workflow.
- **Stop** ends the run, including any process that called this workflow.

An approval controls which step runs next. The agent already working on a step follows its
[permission mode](./permission-modes.md). To review a plan before any changes are possible, use
permissions that require approval for those changes.

## Link a project file

Select a **Skill** node and choose **Browse project skills** to find `SKILL.md` files. On an
**Instructions** node, choose **Browse instruction files** for files such as `AGENTS.md` and
`CLAUDE.md`. Search by file or folder to find another Markdown file. The picker searches the
project on the selected machine. It uses the project file index, so ignored files and personal
skills outside the project may be absent.

Check the path and preview the file, then choose **Link file**. The node stores the relative
path. Each time you choose **Open file**, the editor reads the file from the project folder, even
if you opened the editor from a thread with a separate worktree. To get there from an agent or
process, select its guidance connection in the inspector.

**Unlink** brings back the node’s draft text and source label. Linking, unlinking, undoing a
canvas change, and duplicating a workflow all leave the file alone. Two nodes linked to the same
path share one file.

### Change the file

1. Choose **Open file → Edit file**. Check the project, machine and path before editing.
2. Choose **Review changes** to see a diff. Go back to revise it or choose **Save file** to
   write to the project. This changes the file for everyone using that checkout, including
   other workflows. Workflow autosave and undo only affect the graph.
3. If the file changed elsewhere, compare your draft with the newer version. **Reload from disk**
   discards your edits. **Keep mine** replaces the version shown in the diff with your draft.
   A further change prompts another review.

If you can only read the file, you can still inspect it. Finish any pending save in Files before
editing the same file in the editor.

## Save and reopen a workflow

Choose **Save**, check the project and machine, and enter a unique name. You can save an
unfinished graph. The project's Loopy server stores it outside your Git checkout. Other clients
with access to that environment can open it, so keep credentials out of the graph.

After the first save, the editor saves edits automatically. Wait for **Saved** before closing the
window. A link to a saved workflow opens that workflow even if you last viewed a different one.
On an older server that says **Session draft**, you can only keep the draft in the open window.

Use **Workflow actions** beside the name to **Rename**, **Duplicate** or **Archive**. Renaming
keeps the same link. A duplicate starts with its own undo history. To bring back a workflow,
open the picker, choose **Archived**, then **Restore**. If another workflow has taken the name,
enter a different one.

## Recover an edit

If you see **Not saved**, keep the window open. Restore the connection and choose **Retry**.
If another client saved first, the editor pauses autosave so you can decide which edits to keep.

- **Save as copy** keeps your edits in a new workflow and leaves the other client's version alone.
- **Load latest** asks before replacing your edits and undo history with the server's version.

If someone archived the workflow, save your edits as a copy or discard them and return to the
library. Restoring an archived workflow is a separate action.

## Choose a workflow for chat

On web or desktop, open a saved workflow and choose **Set as project default**. Confirm the change
to apply it to future messages in conversations that follow the project default. **Clear project
default** removes it. A project and a folder with the same name on another server have independent
settings.

In a project with saved workflows, use **Choose workflow** above the composer on web, desktop or
mobile. Your choice follows that conversation across devices.

| Choice              | What happens on your next request                                                 |
| ------------------- | --------------------------------------------------------------------------------- |
| Use project default | Follow the project's current choice. If it has none, chat normally.               |
| A named workflow    | Use it for just this conversation, even if the project default changes.           |
| No workflow         | Chat normally until you choose another option, even if the project has a default. |

A request appears in the conversation once. Loopy starts an agent turn only when the workflow
reaches a step that needs one. If a selected workflow is archived, incomplete or missing a linked
file, fix it, choose a different workflow or explicitly choose **No workflow** before sending.

## Start a workflow automatically

Saving or importing a workflow never starts unattended work. After you save one with an automatic
trigger, open **Automations** and choose **Activate**. Activation pins the saved version, its
linked workflows and the model its runs use, and it needs Labs → Workflows on.

- **On a schedule** runs every few minutes or at a time of day in the server's time zone. A time
  of day missed while the server was off is skipped, and so is any time while the previous run is
  still going.
- **New GitHub issue** and **New pull request** check the project's repository about once a minute.
  Only items opened after activation start a run, one each. Each automation starts up to five
  runs per poll. If a start fails, the automation stops processing that poll and retries on the
  next one. After three consecutive failed starts it turns off. Check the error in **Automations**,
  fix the cause and choose **Activate**. Reactivation skips items opened before that point.
- **Webhook request** gives the workflow a private URL. Each request starts one run, and a repeated
  delivery ID or `Idempotency-Key` header starts nothing new. **Rotate** replaces the URL.

Saving or archiving the workflow pauses the automation until you activate it again. If a linked
workflow changes or the pinned model becomes unavailable, its runs stop: **Automations** shows why,
and **Activate again** picks up the change. **Turn off** stops it. The run's trigger appears in
run history.

## Follow a run and answer reviews

Choose **View workflow run** in the conversation or **Run history** in the editor, or find the run
with your other workflow runs on the Workflows page. The run shows the original request, the
steps that ran and any decisions waiting for you. On web or desktop, select a node to inspect its
result. Switch **Workflow version** to inspect a nested process. On mobile, open the run to answer
a review and optionally add a reason.

A run keeps the graph, nested workflows and linked guidance it started with. You can edit the
workflow, change the default or close the window without changing a pending review. Finish or
cancel the current run before sending another request in that conversation.

If a run pauses, check the failed step, address the problem and choose **Resume** to retry.
Completed steps keep their results. **Cancel run** stops the run permanently. To use revised
instructions or start over, start a new run.

## Share a copy

In **Templates and sharing**, choose **Export workflow**. Review the instructions, including
those of nested workflows, before you choose **Download JSON**. The file includes inline text,
relative paths and each step's model. Choose another model for a step whose provider the
destination doesn't have. Linked file contents, previous runs and your chat preferences stay on
the original server.

In the destination project, choose **Import workflow**, select the JSON file and review the steps.
Choose a new name and select **Create workflow**. This creates independent copies of the workflow
and its linked processes. Check that linked paths point to the files you expect in this project
before running it. Importing a copy leaves the project default unchanged.

For custom code, see [TypeScript workflows](./workflows.md).
