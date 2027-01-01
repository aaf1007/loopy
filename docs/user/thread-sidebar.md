# Working with threads

By default, a new thread in a Git project starts in a **New worktree** with its own
branch and files. Choose **Current checkout** to work with your existing edits.
If you already set a workspace preference, Loopy keeps it.

## Start a thread

On web and desktop, **New thread** opens the project picker when you have more than one
open project. Archived projects don't count. **Shift-click** to start in
the current project, or use a project's own new-thread action. A new thread carries
your model and mode selections, unless the destination project has its own model default.
Its branch and workspace mode come from your configured defaults. To continue in
an existing worktree, use **New thread in this worktree** from the branch toolbar.
In the Inbox layout, while the sidebar is filtered to one project, the sidebar's **New thread**
button starts the thread in that project instead of asking which project to use.

On mobile, **New thread** starts in the current thread's project, or else in the
project the thread list is filtered to, or else in the last project you opened
or chose on that device. If none is available, the project picker opens. Turn
off **Settings → General → Use last project** to choose a project every time.
When you pick a project that is on more than one machine, the thread starts on
a connected one if any is connected.

When you change a new thread's project, T3 Code stays in the current environment
if that project exists there. Otherwise it selects an environment that has it.

### Coordinate related threads

On a supported desktop or web host, open the menu of a saved project thread and
choose **Promote to Lead**. Set a goal and select any threads you want to follow
in that project. You can also use the command palette. Promotion keeps the same
conversation, files, model and permissions. It starts no work.

Choose **Lead** in the thread header to see linked conversations and delegated
agents. Open a pending decision to handle it in its original thread. Under **More
Lead actions**, choose **Edit Lead** to change the goal or links, or **Mark complete**
to keep the links and reopen the goal later. On older hosts these actions may
appear directly in the dialog. **Stop leading** removes the goal and links. Your
conversations, drafts and independently started work remain available. A new
promotion starts with no links or prior approvals.

To divide a job, choose **Lead** → **Assign workers**. Give two or three workers
different tasks. For example, one can fix a receipt calculation while another writes
a regression test. Pick a bot for each task or choose **No bot** to use the Lead’s
model. **Review tasks** shows what each worker will receive.

**Approve once and start** opens a supervised thread per task in its own worktree
from the project’s latest local commit. Project setup scripts may run. Workers receive
their assigned task without the rest of your conversation. Follow their progress
in **Lead**, open a worker to review its changes, then choose **Back to Lead**.
If only some workers start, check the individual threads before submitting more work.
Changes stay separate until you bring them together. Changing the Lead, including
assigning workers, ends its current daily check. Open **Daily check** and dismiss the
ended check before reviewing a new one.

For one bug report or a daily update, open **More Lead actions** and choose
[**Fix a project** or **Daily check**](./bots.md#fix-a-project).

### Start without a project

A thread does not need a project. To start one without a project, click **or
start without a project** under a new thread's heading, pick **No project** from
the project menu in that heading or from **New thread in...** in the command
palette, click the pen button on the sidebar's **Threads** heading in the Projects layout, or
press `mod+alt+n`. On mobile, pick **No project** from the project
list. It starts on your current machine; before sending, pick another machine
from the machine menu to move it there. To move a draft into a project, pick the
project in the heading.

Each thread without a project works in its own folder under `~/.loopy/scratch` (the
`scratch` folder of your T3 data directory), named after its date, the first words
of its first message, and a short id, like
`2026-09-25-convert-these-pngs-to-webp-a1b2c3d4`. Deleting a thread keeps its
folder, so the files the agent wrote stay until you delete them. Branch, worktree, and diff controls stay hidden because
these folders are not Git repositories. This is unavailable when the data
directory itself sits inside a Git checkout.

When the work grows into something real, pick **Turn into project** from the
thread's menu. The thread's folder becomes a project where it is, so nothing
moves and the agent keeps working in the same place. Other threads in that folder
move with it. Rename the project in its settings, and use **Initialize Git** to
get branch and diff controls.

### Start in the background

In a desktop browser or the desktop app, press `Cmd+Enter` on macOS or `Ctrl+Enter`
on Windows and Linux to start a new thread and immediately open another draft. The
next draft keeps the workspace mode and base branch you selected. With **New
worktree**, each background submission creates its own worktree.

To send the same prompt to several models on web or desktop, **Shift-click** models
in a new thread's model picker to add or remove them. A regular click returns to a
single model. Choose a base branch and send. Each selection starts a separate thread
and worktree while you stay in the new thread composer. This requires a Git project.

## Worktrees

Open a Git project in the **Projects** sidebar. When it has more than
one checkout, the project folder shows the main working directory’s threads directly
under the project and a row for each linked worktree in use. Expand a branch to see its
threads.

A worktree is in use while it holds an unsettled thread (snoozed threads and delegated agents
count), an unsent draft, or the conversation you have open. A worktree Loopy creates for a new
thread shows as soon as the thread starts, before the first reply. Other checkouts, such as ones
made outside Loopy or ones whose threads are all settled, wait under **Show N more worktrees**
below the project’s worktrees. Choose it to list them and **Show fewer worktrees** to tuck them
away. The list starts closed each time Loopy opens. Hiding a worktree changes nothing on disk.

- Choose **+** on a worktree such as `loopy/sidebar` to open a draft in that folder.
  Choose **+** on the project to use its main working directory. To create a separate
  checkout, use **New worktree** from the project menu.
- From an open conversation, use the branch in the header or **New thread here** in the
  command palette. To bring a [bot](./bots.md) into the new thread, select it in the
  composer before sending.
- Choose **Show flat thread list** to return to one list for that project. Choose
  **Group threads by worktree** to bring back the folders. Loopy remembers this choice
  on the device. In the Inbox layout, threads stay grouped by activity.
- On mobile, filter to one project. Use the **Worktrees** or **Threads** switch and the
  **+** beside the checkout you want. Tap **Show N more worktrees** for the others.

A **Shared checkout** notice names another chat using the same branch and files,
including uncommitted edits. A branch switch there affects both chats. Independent
chats in one Git checkout take turns. If you see **Checkout in use**, send your
message again when the other chat finishes or start a new worktree to work in parallel.
Side chats and agents delegated to share the checkout can still work with their
parent thread. Settling one chat leaves the other chat’s checkout in place.

Check the folder and host in the worktree tooltip if two branches look alike. A detached
checkout shows the folder and a short commit ID. If a folder moves or the host goes
offline, the previous conversations remain visible. Reconnect and use **Refresh worktrees**
in the project menu. If the original folder is gone, start a draft in the correct checkout.

## Work in several chats

On web and desktop, choose **Split** in a wide project chat and search for another
thread on the same machine. Pick a result to open it on the right. Threads in saved
split views stay with their existing group.

You can also drag a thread from the sidebar to an edge of the open chat.
The highlight shows where the new pane will go. Release to split, or press `Escape`
to cancel. You can also choose **Split right** or **Split below** from a thread’s
sidebar menu when there’s room.

Drag another thread to an edge of any pane to split it again. Drop in the middle
to replace that pane, or on the message box to attach the thread as context.
Click a pane to direct shortcuts to it. A small mark beside the header shows
which pane has focus. Selecting a visible thread in the sidebar focuses its pane.

Drag a divider to resize the chats or double-click it to divide the space evenly.
You can also focus the divider and use the arrow keys. Maximize a pane to work
in it alone, then restore the layout. If the window gets too small for all the
panes, Loopy shows the active chat until there’s room again.

Closing a pane leaves the conversation and its draft in place. When one pane
remains, it becomes a regular chat again.

### Keep several split views

Open a thread outside your split views to see it on its own. Your existing
layouts stay intact. Drag another thread to an edge of that chat to start a
new split view.

You can also select threads with Cmd-click on macOS or Ctrl-click
on Windows and Linux. Right-click the selection and choose **Open in new split
view**. The selected threads must fit in the available space. Use the menu on
the group to name it.

Choose a group in the sidebar to return to its last focused pane. Opening a
thread from another group switches to that group. Loopy remembers your groups,
pane sizes, and focus in this browser or desktop app when you restart. Tabs
in the same browser profile share groups and can focus different chats.

Threads in a group show their activity there. In Inbox, the **Working** count
shows separately how many are in split views. Choose a group's attention
indicator to open a thread that needs you. Use **Show all** to see every
thread in a large group.

Use a pane’s sidebar menu to move it to another group or close it. If the
destination is dimmed, enlarge the window to make room for another pane.
To return all the threads to their usual places, choose **Dissolve split view**
from the group menu. This keeps all conversations and drafts and lets work
continue.

## Pin and reorder threads

Pin a thread from its menu to keep it above your active work.

On web and desktop, unpinning, settling, snoozing, and archiving a thread each show
a notification with **Undo** for five seconds. Undo restores the thread's previous
state, including its pinned position, and reopens an archived thread you were
viewing. Discarding an unsent draft from the sidebar works the same way: Undo brings
back its text and attachments. `mod+z` triggers the most recent Undo, even from the composer; see
[Keybindings](./keybindings.md#commands-with-special-behavior).

On web and desktop, you can also drag files from your computer onto any thread row:
the thread opens and the files are attached in its composer, ready for
your next message. The same per-message file limits apply as when attaching
files directly; see [Attach files](./composer.md#attach-files).

On web and desktop, pinning or unpinning a thread keeps the sidebar at your current
scroll position instead of following the thread to its new place in the list.

Pinning does not prevent automatic settlement. Settling a thread removes its pin.

On web and desktop, drag a thread between sections to change its state. Drag a thread up into
the pinned section to pin it at the spot you drop it; drag a pinned thread down into the active
list to unpin it. Dragging a thread onto the **Settled** header settles it, and dragging a settled
thread into the active list un-settles it. A snoozed thread can be dragged out of the snoozed
shelf, which wakes it, but threads cannot be dragged into the shelf because snoozing needs a wake
time. Dragging a pinned thread out of the pinned section does not ask for unpin confirmation.
Pinned and active boundary labels appear only while dragging, without moving the rows. The
other rows slide aside to show where the thread will land. When you cross into another section,
the dragged thread shows the action the drop performs, with its icon: **Pin**, **Unpin**,
**Settle**, **Un-settle**, or **Wake**. Its status and hover actions hide during the drag. A pinned
thread keeps its pin only while it stays in the pinned section; once it leaves, the badge takes
over. Reordering within the same section shows no badge. When there are no pins, drag to the top
edge to pin a thread. Section labels stay readable for the whole drag, and the section the
thread is over takes the accent color. Section labels also
identify empty sections and a collapsed settled shelf.

Drag within the pinned or active section to change its order. Other rows slide aside to show the
spot where the thread will land. Drops into either section keep the position you choose. On
mobile, open a thread's menu and choose **Arrange threads**. Drag a handle within or between
**Pinned** and **Active** to reorder, pin, or unpin. Drop onto the **Settled** divider to
settle a thread. The dragged card shows the action before you release it. Expand **Snoozed**
or **Settled** to drag a parked thread back into either live section. Each drop saves; close the sheet to return to the thread list.
**Move up** and **Move down** are also available in the thread menu. The server
saves the order, so it survives a refresh and appears on your other connected devices.

To act on several threads at once on mobile, open a thread's menu and choose **Select**, then
tap the others. **Actions** can unpin, settle, snooze, retitle, or delete all of them. Threads
that could not be changed stay selected so you can try again.

On web and desktop, the list also animates section changes made with thread actions such as
**Pin**, **Settle**, and **Snooze**. These transitions respect your system's reduced-motion
preference. While dragging, rows follow the insertion gap without replaying a second transition
after the drop.

By default, active threads move to the top on your latest message (or when created or un-settled).
Change **Settings → General → Thread order** to sort by creation time or **Manual** instead. In
**Manual** order, new threads appear above the active threads you have arranged, settling clears a
thread's active position so **Un-settle** returns it to the top, pinning and snoozing preserve its
active position until you move it again, and activity does not change the order. The settled shelf
continues to use settlement time.

If dragging is unavailable for one environment, update the T3 Code server running in that
environment. Pinned and active reordering require server support. Threads from older servers keep
their default order until the server is updated.

To generate a fresh title from the conversation, open a thread's menu and choose
**Regenerate title**. The action is unavailable while title generation is in progress
or when the connected environment needs a server update.

To change how titles are written, add **Thread title instructions** in **Settings → Threads →
Text generation**, under Advanced, such as a length limit or an identifier to put first. They apply to new and
regenerated titles. Select a project to give it its own instructions.

Agents connected through T3 Code can use the same server-owned metadata workflow to
rename a thread, regenerate its title, or link and unlink a pull request. These changes
appear on web, desktop, and mobile without requiring the originating browser to remain
open.

### Fold working threads (beta)

Threads that are working or waiting on work they will resume from move into a collapsed
**Working** section below the active list.
That includes subagents, watched pull requests with checks still running, Claude monitors,
and background commands or other monitors the agent says it is waiting on. A dev server or other process an agent leaves running does not keep a thread
there. A thread returns to the top of the active list when it finishes, fails, or needs an approval or
answer. The Working section lists the thread you last sent work to first. Pinned threads stay in
the pinned section.

This is on by default. Turn it off with **Settings → General → Working section** on web and desktop,
or **Settings → General → Working section** on iOS and Android. Each device keeps its own
choice.

While this is on, the active list is ordered by when each thread last came back to you, so you
cannot drag or move threads within it. Your saved order returns when you turn it off.

### Group threads by project

On iOS and Android, turn off **Settings → General → Group threads by project** to see one list
across projects on Home and in the sidebar. Select **All projects** if you previously filtered
the list to one project. By default, the thread you last messaged appears first below your pins.
You can change that order under **Settings → General → Thread order**. Turning grouping back on
restores the projects you had open or collapsed on that device.

On web and desktop, select the layout name at the top of the sidebar to switch between
**Projects** and **Inbox**. Projects groups threads by project. Inbox lists them by activity.
You can also change this in **Settings → General → Sidebar layout**. Each device keeps its own choice. In the Projects layout, pinned threads stay on top, threads without a project are listed
under **Threads** below the projects, Snoozed and Settled stay below that, and there is no Working
section. Select a bot in the chat list to open [its Home](./bots.md#talk-to-scout-at-home).
Select a [coding agent](./bots.md#work-on-two-tasks-with-one-agent) to find its project chats.
Unsent drafts sit in their project or under **Threads**, marked **Draft**, or at the top
when their project isn't in the list.

A thread that needs you, failed, has an unread reply or is still working shows as a card with its
status and branch, as in the Inbox layout. Quiet threads take one line with their age. A card stays
open while you read its thread and folds to one line when you move on.

Click a project to open or close it. A closed project shows how many of its threads need you.
A new project shows as soon as you add it. Once a project has threads but none of them are
active, it is normally hidden. Pin the project or pick it in the project filter to keep it visible.
A pinned thread or draft in a linked worktree can also keep the folder visible. An archived
project shows last while it still has active threads. A project that lives only on another machine
shows that machine's name.

Drag a project to reorder projects; this switches the project sort to **Manual**. Drag a thread to
reorder it within its project (which switches **Thread order** to **Manual**), or to the top to pin
it. A thread cannot move to another project. `mod+1` through `mod+9` and the next and previous
thread shortcuts follow the order you see.

Expand the agent count below a thread to see each agent’s name, branch and status. Choose a
row to open the conversation. Opening a conversation leaves your Git checkout alone. While an
agent is still at work, finished agents wait under **N done** below it. Hover a finished agent and
choose **Settle thread** to [settle](#settle-finished-work) it, or hover **N done** to settle them
all at once; once every agent is done, the group line offers the same button. The parent thread
and the other agents stay as they are. Settled agents collect under **N settled** at the end of
the group. Expand it and choose **Un-settle thread** to bring one back.
You can send another message to a managed agent. A lock marks a view-only session.

Ask Loopy to “work on a worktree” to continue the current conversation in a separate checkout.
For parallel work, ask for an agent per task, each in its own worktree. Each starts from the
parent’s committed revision unless you name a base. Uncommitted edits stay in the original checkout.

Hover the **Projects** heading to filter projects or add one, and
use the pen button on a project, or right-click it, to start a thread there.

## Settle finished work

Choose **Settle thread** from its menu to move finished work out of the active list
without deleting the conversation. **Un-settle thread** restores it to active work
and prevents automatic settlement until new activity resumes the usual rules.
Manually settling an idle thread dismisses unanswered async questions without
sending an answer or restarting the agent. Settling also closes the thread's
terminals that wait at an idle prompt, and keeps their output. A terminal that
runs a command, such as a dev server, stays open unless its action has **Stop this action
when the thread settles** enabled in Settings > Projects > Actions. You can also set
`"stopOnSettle": true` on a `loopy.json` action and import it there. Start the command through
that action so Loopy can stop its terminal and child processes. Commands started through an
agent's own shell tools are managed by the provider.

To reclaim disk space from settled work, turn on **Run in the thread's worktree when the
thread settles** for one of the project's actions, or set `"runOnSettle": true` on a
`loopy.json` script, for example `cargo clean`. It runs each time a thread in its own
worktree settles, manually or automatically, even if a terminal there still runs a
command such as a dev server. Threads in the project's main checkout skip it. Its terminal
closes when the command succeeds and stays open when it fails.

On web and desktop, press a thread's **Settle** button and drag up or down to
settle every thread in that section between it and the one you release on.
The **Un-settle** and **Wake** buttons work the same way in their sections.
Press `Escape` while dragging to cancel.

By default, environments settle inactive threads after seven days and settle
threads whose pull request merged. A closed pull request can also settle an idle
thread. An empty thread's inactivity counts from when it was created.
Work in progress, pending questions or approvals, and background work the agent
is waiting on prevent automatic settlement. An open pull request does not prevent inactivity
settlement unless you turn on **Keep threads with a PR** in **Settings → Threads**,
but an old closed or merged pull request does not settle work you
resumed after it closed. Only your own messages count as resuming. A turn that
finished background work or a pull request watch starts on its own does not.

To keep one thread out of the settled shelf no matter how long it sits idle, open its menu,
choose **Auto-settle behavior**, and pick **Never**. The current option is checked. Pick
**Follow settings** to return to the rules in **Settings → Threads**. While those rules are off,
a thread on **Follow settings** does not settle automatically either. Manual settle, snooze, and
archive still work while it is set to **Never**.

Change these rules in **Settings → Threads**.
They continue to run when your apps are closed. On web and desktop, choose an environment at the
top to change only its rules, or **All environments** to update connected environments together.
Mixed values show where the selected environments disagree. Mobile applies these
rules to connected environments that support shared settings. Offline environments
and older servers keep their previous values. Changing a rule does not reopen
already settled threads.

### Settle or archive

Settle is for work that is done for now. A settled thread stays in the sidebar's Settled
section and in search, and a message to it, from you, an agent, or a scheduled task, makes it
active again. Archive is for work you want out of the way. An archived thread leaves the
sidebar and search and shows only in **Settings → Archive**, where you can unarchive or
delete it. It refuses new messages, including ones from agents and scheduled tasks, until you
unarchive it. Removing a project deletes its threads either way.

A scheduled task that posts into one thread keeps running after you archive that thread, and
each run fails. Settle the thread instead, or move or pause the task in **Settings → Scheduled
tasks**.

## Link a pull request

The server finds the PR for each unsettled thread's saved branch, even when your
apps are closed. Settled threads keep their saved links. Update the server if
automatic branch links do not appear.

On web and desktop, right-click a pull request link in a thread and choose
**Link to thread** to select a different PR. Use **Unlink from thread** on the
same link to return to the branch PR, if one exists.
The linked pull request participates in automatic settlement.

## Find and reference work

On web and desktop, open the command palette with `Cmd/Ctrl+K` to search threads
across connected environments by title, branch, pull request, or project.
Threads you open often or recently rank higher, and for three weeks the thread
you last picked for a query ranks higher when you type that query again.
Threads whose messages contain all your words appear below, under **In
messages**, and open at the matching message. Message search needs at least
one word of three or more letters, or two for Chinese, Japanese, and Korean.
On mobile, the thread list search also lists message matches and opens them at
the matching message; on an iPad with a keyboard, `Cmd+K` opens the same
palette.

With a thread open on web or desktop, the palette also lists the actions from
its title menu, such as **Settle thread**, **Snooze**, and **Rename thread**.

Use **Settings → Keybindings** to find or customize shortcuts for searching files
and copying a thread reference. A copied reference uses the thread's pull request
link when available, otherwise a link to the thread, which opens it from anywhere
you paste it and pastes into a composer as a thread chip (see
[sharing a thread](./prompt-links.md#share-a-thread)). To copy the thread even
when it has a PR, choose **Copy → Thread** from its context menu, or **Copy
thread** from its long-press menu on mobile.
**Thread ID** copies the bare ID for scripts and the `t3` CLI. See
[keybindings](./keybindings.md) for custom configuration.

## Inspect agent work

**Limited** means the provider stopped on a usage or rate limit. The conversation
keeps the provider's explanation. Retry after the limit resets, or switch to
another provider instance.
Press **Resume** in an empty composer to continue a limited or interrupted turn
manually when the provider supports native continuation, or send a message to continue.
Do this when the provider reports no reset time, because nothing continues the turn on its own.
Queued messages stay saved while the limit blocks the thread. They run after
the continuation finishes. If the queue was held by a restart, resume it then.

When the provider reports a reset time, choose **Resume at reset** to schedule a
continuation. You can cancel it from the thread. Enable **Resume after
usage limits** in **Settings → Threads** to schedule limit stops by default.
The environment must be running when the reset arrives; it resumes overdue
continuations after a restart. Stopping the thread, sending a new message,
archiving, or settling it prevents a pending continuation from starting.

Choose **Snooze until reset** to hide the thread until its allowance returns.
Snooze and auto-resume are independent: snooze alone wakes the thread without
sending a message; enabling both wakes and continues it. **Wake now** cancels
the snooze. Enable **Snooze until limits reset** in thread behavior settings to
snooze limit stops by default. Providers without a reset time offer manual
retry and the normal snooze choices.

Use **Agents** to follow work delegated to subagents. Select a subagent there
or on its conversation card to open its thread in the main view. Use Back to
return to the parent.
Stop on a thread also stops the subagents it delegated to.
Before archiving the parent, wait for its delegated tasks to finish or cancel them.

An agent can delegate three levels deep and keep eight delegated tasks running in
one thread. A message it sends to a finished subagent counts as a running task
again; your own messages to a subagent are never refused. An agent that reaches a
limit is told which one. To change them, set
`delegateTaskMaxDepth` (1 to 10) or `delegateTaskMaxLiveChildren` (1 to 64) in
`settings.json` in the server's `userdata` directory, such as
`~/.loopy/userdata/settings.json`.

Subagent threads started by the agent can't take messages; message the parent
thread instead. When such a subagent needs an approval or an answer, the parent
thread asks for it.

Expand a tool call in the conversation to see its full command and output.
Summaries shorten shell wrappers and can still describe the latest call after it
finishes; the call's own result shows its status.

On web and desktop, the thread details card lists the local servers that the
thread's terminals or its Claude agent started, with their ports. Not every one
serves a web page. A server the agent started stays listed after the agent's
turn ends.
Select a server to open it in the browser panel. **Stop** ends the server's job
and keeps the agent, the terminal, and T3 Code running. Stop needs terminal
access to the environment and is not available on Windows.

On mobile, the same list is under **Servers** in the thread's Git overview. Tap a
server to open its page on your device. If the environment has its preview tunnel
turned off, the page opens in the thread's browser instead. Touch and hold a
server to choose, or to stop it.

To choose what the thread details card shows, right-click the card or open
**Settings → Appearance → Thread details**. Hidden rows keep their keyboard
shortcuts, such as Open in editor and project scripts. **Reset to default** brings
back the standard rows.

## Open a thread beside the one you are in

On web and desktop, a side chat and a
[thread on a linked machine](remote-access.md#read-a-linked-machines-threads)
open the same way. Click one to open it as a tab in the right panel, so the
thread you are in stays in view. Hold ⌘ (Ctrl on Windows and Linux) while you
click, or middle-click, to open it in the main view instead. With the keyboard,
Enter and ⌘/Ctrl + Enter do the same. Right-click for **Open in side panel** and
**Open in main view**.

To make the main view the place a plain click opens them, set **Settings → Chat →
Open side chats and linked threads in** to **Main view**. The modifier then opens
the side panel.

From a tab, **Open in main view** at the top of the tab, or in the tab's
right-click menu, moves it to the main view. The bottom of the view depends on
the thread: a side chat has a composer, and a thread on a linked machine is
read-only with **Connect to interact**.

Subagents and other thread links open in the main view. A subagent you delegated
has a composer there, and a subagent the agent started is read-only.

On mobile, side chats and read-only threads on a linked machine open in the
inspector on layouts that have one. Choose Maximize to fill the screen.
On other layouts they open full screen.

## Side chats

A side chat lets you ask a question about a thread without adding to it. It starts
with what the thread knows, and the thread keeps working while you ask.

On web and desktop, start a message with `/side` or `/btw`, then your question.
You can also choose **Side chat** from the **+** menu in the right panel. The side
chat opens as a tab there, with its own composer. Side chats do not show in the
sidebar. Find one again under **Side chats** in thread details, where it opens
[beside the thread](#open-a-thread-beside-the-one-you-are-in).

A side chat works in the same folder as the thread and starts with the permissions,
model, and reasoning level shown in the thread's composer, including for its first
reply. Change them for an individual side chat in its composer. Later changes to the
parent do not change existing side chats.

To use what you learned, choose **Add to chat** at the top of the side chat, or type
`@` and a word from its title in the thread's composer. The thread's message gets a
link to the side chat, and the agent reads as much of it as it needs. This works
while the thread is busy, once you have sent a message in the side chat. An agent on
an external OpenCode server cannot read the link, so put the details in your message
instead.

Closing a side chat you never sent a message in deletes it. To delete one you used,
choose **Delete** at the top of the side chat. Deleting a thread also deletes its
side chats. Archiving a thread also archives its side chats and stops their work, and
unarchiving the thread brings them back.

On mobile, a thread lists its side chats above the composer. Tap one to open it and
answer its questions.

## Choose which alerts you get

On web or desktop, open **Settings → General → Notifications → Notify me about** to
turn completions, failures, approvals, input requests, usage limits and guest
requests on or off. All are on by default. A state you turn off sends no desktop
alert, sound or in-app notification on this device. The thread still shows it in the
sidebar. Turning a state back on won't replay missed alerts.

This only filters alerts: **Thread notifications** and **In-app notifications** still
decide how you hear about the rest. Phone alerts
have their own [mobile notification settings](./mobile-notifications.md).

## Snooze until later

To change the choices in the snooze menu, open **Settings → Threads → Snooze options**.
Each option is a duration, such as 3 hours, or a time on a day, such as 9:00 PM
tomorrow. A weekday means the next one after today. Menus list the options soonest
first and hide a today option after its time passes. Saved with **All environments**
selected, the options apply to every connected environment, and the mobile app uses them too.

Choose **Snooze → Custom…** from a thread's menu to pick a date and time in your
local time zone, or a duration in minutes, hours, or days. Durations start when
you confirm; one day means 24 hours. On web and desktop, you can also snooze
several selected threads together. Choose **Wake thread** to bring a thread back early.

A snoozed thread keeps working and stays hidden until its wake time, even while
its agent wakes itself for background work. It comes back early for an approval,
a new question, a failed run, or a message or answer you send. You can snooze an existing
question and answer when the thread wakes; the question stays unanswered.
