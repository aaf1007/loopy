# Design a workflow in Studio

Studio gives you a blank canvas for deciding how work should move between agents, where you want
to review it, and which instructions each step needs. You choose the steps and their order.

**Drafts disappear when you reload or close the window.** You can switch threads, visit another
project, and return to your draft in the same window. Each project on each connected machine has
its own draft, even when two projects share a name. Signing out also clears the drafts.

## Open your project's canvas

On web or desktop, right-click the project in the sidebar and choose **Open Studio**. From a
thread, choose **Open Studio** in the command palette to open that thread's project. If Loopy asks
you to choose, check the machine and folder. Use the project name at the top to switch drafts.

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

## What happens when I send a message?

Chat works as usual. Studio drafts never change your prompts, launch agents, install skills,
register hooks, or run commands. A review step on the canvas describes where you want approval.
It cannot block an agent in a chat.

You can use Studio with the Workflows setting turned off. To run a TypeScript workflow on a
server, see [Workflows](./workflows.md).
