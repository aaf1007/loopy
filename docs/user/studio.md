# Design a workflow in Studio

Studio gives you a blank canvas for deciding how work should move between agents, where you want
to review it, and which instructions each step needs. You choose the steps and their order.

**Choose Save and give your workflow a name to keep it.** Until then, it stays in this window.
You can switch threads or projects and come back to your draft. Closing or reloading the window
or signing out clears unsaved work.

## Open your project's canvas

On web or desktop, right-click the project in the sidebar and choose **Open Studio**. From a
thread, choose **Open Studio** in the command palette to open that thread's project. If Loopy asks
you to choose, check the machine and folder. Use the project name at the top to switch projects.

A new project opens a blank canvas. If you already have workflows, choose one from the library.
Studio remembers the last one you opened for each project in this window. Use the workflow name
beside the project to switch workflows or choose **New**.

## Build with Ask Agent

Choose **Ask Agent** on the canvas, or open a node and choose **Ask about this node**.
Describe your process in your own words. For example, try this on a blank canvas.

> Draft a specification. Ask for my approval before implementation. Send revisions back to
> the author, then run tests after implementation.

Studio previews the proposed workflow. Expand an entry under **Proposed changes** to read
the edits. **View original** shows the current canvas. You can ask for another change before
accepting, such as “Add a test plan to the specification.” Select a node in the preview to
focus the next question. The agent can still suggest changes elsewhere in the workflow.

- **Apply changes** adds the proposal to the canvas as one edit. **Undo** reverses it.
  As with manual edits, named workflows autosave. Give a new workflow a name to keep it.
- **Discard** drops the proposal. Closing the panel keeps the conversation while this editor
  stays open. If you change the canvas, ask again before applying an older suggestion.

Ask Agent uses the project's text generation settings. Studio sends the workflow, including draft
text and linked paths, the selected node and recent messages. It does not attach the contents of
linked files. Use **Open file** to edit those separately. Chat history is not saved with the workflow.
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

## Link a project file

Select a **Skill** node and choose **Browse project skills** to find `SKILL.md` files. On an
**Instructions** node, choose **Browse instruction files** for files such as `AGENTS.md` and
`CLAUDE.md`. Search by file or folder to find another Markdown file. The picker searches the
project on the selected machine. It uses the project file index, so ignored files and personal
skills outside the project may be absent.

Check the path and preview the file, then choose **Link file**. The node stores the relative
path. Each time you choose **Open file**, Studio reads the file from the project folder, even
if you opened Studio from a thread with a separate worktree. To get there from an agent or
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
editing the same file in Studio.

## Save and reopen a workflow

Choose **Save**, check the project and machine, and enter a unique name. You can save an
unfinished graph. The project's Loopy server stores it outside your Git checkout. Other clients
with access to that environment can open it, so keep credentials out of the graph.

After the first save, Studio saves edits automatically. Wait for **Saved** before closing the
window. A link to a saved workflow opens that workflow even if you last viewed a different one.
On an older server that says **Session draft**, you can only keep the draft in the open window.

Use **Workflow actions** beside the name to **Rename**, **Duplicate** or **Archive**. Renaming
keeps the same link. A duplicate starts with its own undo history. To bring back a workflow,
open the picker, choose **Archived**, then **Restore**. If another workflow has taken the name,
enter a different one.

## Recover an edit

If you see **Not saved**, keep the window open. Restore the connection and choose **Retry**.
If another client saved first, Studio pauses autosave so you can decide which edits to keep.

- **Save as copy** keeps your edits in a new workflow and leaves the other client's version alone.
- **Load latest** asks before replacing your edits and undo history with the server's version.

If someone archived the workflow, save your edits as a copy or discard them and return to the
library. Restoring an archived workflow is a separate action.

## Does Studio change ordinary chat?

Chat works as usual. Saved and unsaved workflows in Studio never change your prompts, launch agents, install skills,
register hooks, or run commands. A review step on the canvas describes where you want approval.
It cannot block an agent in a chat. If you edit an actual instruction or skill file, each provider
decides when to read it. Linking a file does not tell you whether an agent has used it.

You can use Studio with the Workflows setting turned off. To run a TypeScript workflow on a
server, see [Workflows](./workflows.md).
