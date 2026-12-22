# Settings and project overrides

On web and desktop, the "Applying settings for …" sentence at the top of Settings pages picks
the project and environment a change applies to. Pages that only hold device preferences, such as
Appearance, don't show it. They start at **All projects** and **All environments**
and stay selected as you move between categories or search for a setting.

Preferences saved on this device, such as appearance, confirmations and browser profiles, ignore
the environment selection. On the Browser page they are read-only while a project is selected,
though profiles can still be added, renamed and removed. Everything else is stored on a server.
Choose one environment to edit its settings, or leave **All environments** to edit every connected
environment at once. Offline environments keep their current values; this is a bulk edit, not a
synced global default.

Choose a project to override settings for it on the selected environments. A layers icon beside
each server row's title shows where the value comes from: the built-in default, the environment,
or a project override. Click it to see that chain on every selected environment. An override can
be reset to inherit again. Settings that cannot be overridden by a project are shown read-only
while a project is selected.

When the selected environments disagree, the control shows **Mixed** in place of a value and the
layers icon turns amber. Picking a value applies it to every selected environment.

Changing an environment value never touches a project's own override. When projects override the
setting you are editing, the layers icon counts them and the chain lists each one with its value:
click a project to jump to it, or **Reset all** to make those projects follow the environment
again.

Providers and diagnostics are per machine: they show one environment at a time, the primary
one until you pick another. Every other setting fans out to the selection.

With a project selected, a provider's switch in **Settings → Providers** turns it on or off for
that project only, in either direction: a provider off on the machine can be used in one project,
and one on everywhere can be kept out of another. That project's model pickers follow the switch,
and no new turn there can start on a provider it turned off, including queued messages and
follow-ups from delegated tasks. A turn already running when the switch flips finishes. A delegated
task's result still lands in its parent thread, which sees it on its next turn. Reset returns the project to the
machine's setting. Every other provider setting stays per machine.

On mobile, open **Settings** and use the filter in its header to choose connected environments
and a project. The filter stays available in server-setting pages. With **All projects** selected,
the server-setting pages, such as Threads, Source control & issues and Worktrees, edit the selected
environments' defaults. Choosing a project edits its overrides on the selected
environments. Use **Use defaults** in a page to remove that page's project overrides.
Open **Settings → Projects** to rename the project across its selected
connected checkouts and see where those checkouts live. In the thread list, hold a project's
header to rename, pin, or remove it, copy its path, open its work, or change its icon.
Settings that are environment-wide stay read-only while a project is selected; on mobile that
includes the switches in **Settings → Providers**. When selected
targets disagree, a control shows **Mixed** until you choose one value. Appearance, keyboard,
and other phone-only settings ignore the filter.

## Projects with several repositories

A project covers every repository inside its folder, and any folder you add under **Settings →
Projects → Repositories**; see [Projects with several repositories](multi-repo-projects.md).

## Pin and archive projects

Pinned projects come first in the project pickers: the project picker on a new thread, the
new-thread list, the command palette, the sidebar project filter, and mobile. In the Projects sidebar layout, a pinned project keeps
its group even with no active threads. Pin or unpin a project from its row in any of those lists,
or press the thread pin shortcut (`mod+shift+p` by default) on the highlighted row. **Pin
project** in the command palette and **Settings → Projects** work too. A list keeps its order
while it is open, so a new pin moves up the next time you open it.

Archive a project you are done with in **Settings → Projects**. It leaves the project pickers.
Its threads, settings, and files stay as they are, and archived projects still show in the
Settings project list, marked **Archived**. Choose one there and select **Unarchive** to bring it
back. On mobile, both are in **Settings → Projects → Organize**.

A project on several machines must have every machine connected to pin or archive it.

## Worktree branch names

In **Settings → Worktrees → Worktree branch naming**, choose a static prefix,
a model-selected semantic prefix such as `feat/` or `fix/`, or custom instructions
for the complete name. The static prefix defaults to `t3/`; a trailing slash is
optional, and an empty prefix adds nothing. Invalid characters in a static prefix
are replaced with hyphens. Custom instructions are appended to
the naming prompt and can specify issue IDs, namespaces, and casing.

These settings apply to automatically named new worktree branches. Select a project
to override its environment defaults. Worktree directories keep their original names.
If generation fails, or a custom name is invalid or already taken, the temporary
branch name remains.

## Scheduled tasks on mobile

Open **Settings → Scheduled tasks** to create scheduled tasks or manage existing
ones across your connected environments. Use the settings filter to narrow the
list by environment or project. Each task runs on the environment you choose,
using its project, model, and workspace settings. Fixed-time schedules use that
environment's time zone, which may differ from your phone's. Choose **Once**
to run a task a single time at a date and time in your own time zone. If the
environment is offline then, the task runs when it is back.

Under **Destination**, choose where runs go. **New thread each run** keeps every
run separate. The two one-thread choices start a thread on the first run and post
later runs there: one continues the same conversation, the other starts each run
in a fresh session that doesn't see earlier runs, so the thread stays readable
without the agent's context growing. To move a one-thread task, pick another
thread in its project under **Destination**. Moving such a task to another
project starts a new thread there on its next run.

Deleting a thread also deletes tasks that post into that thread. Tasks that start
a new thread on each run survive deletion of their previous threads.
An archived thread refuses messages, so a task that posts into one stays on and fails
each run until you unarchive the thread or pick another destination. To set a task's thread
aside without breaking it, settle the thread; see [Settle or archive](thread-sidebar.md#settle-or-archive).

You can edit, pause, resume, run immediately, or delete a task from the list.
Webhook tasks only run when their URL is called, so they can't be run
immediately. Tasks that post into a thread are also under **Automations** in that
thread's Git overview: open **More** from its Git menu.
Leaving an edited form asks before discarding unsaved changes.

## Webhook automations

In **Settings → Scheduled tasks**, choose **On webhook**
as a task's schedule to run it whenever another service calls its URL, such as
GitHub on a new pull request or a CI job that failed. A public URL needs a
[T3 Connect](remote-access.md) managed tunnel; after you save the task, copy
its URL from the editor. Without one, the editor shows only the URL's path.
**Rotate** replaces the URL and the old one stops working.

The prompt decides what the agent sees. Placeholders pull values out of the
request: `{{body.path}}` for a JSON or form field, `{{headers.name}}`,
`{{query.name}}`, `{{body}}` for the raw body, and `{{request}}` for everything.
For example, `Review this PR: {{body.pull_request.html_url}}` sends only the
pull request link. A placeholder with no value is left empty.

Each value reaches the agent wrapped in `<webhook-data-…>` tags and marked as
untrusted request data. This helps the agent tell it apart from your
instructions, but it doesn't guarantee the agent ignores what the text says.
Inside a value, every `$`, other currency sign and `@`, and a `/` that starts
a lone word, gets an invisible character after it, so mentions like `$skill`,
`@file` and `/command` don't act. Text copied from a value, such as an email
address or a command, carries that character too. Without a signature, anyone
with the URL can start a run with any content. A signature only proves which
service sent the request: a GitHub payload still carries text written by any
GitHub user.

For GitHub, turn on **Require signature**, keep the header
`x-hub-signature-256`, hex encoding and the `sha256=` prefix, and enter the
same secret in the repository's webhook settings with content type
`application/json`. Requests without a valid signature are rejected. Set this
up on desktop or web; mobile keeps an existing signature check but can't turn
one on.

To run only for some requests, add **Filters**. Each one tests a value named
like a placeholder, without the braces, such as `headers.x-github-event` equals
`pull_request` or `body.action` is one of `opened, reopened`. A task runs only
when every filter matches; other requests are answered normally, logged as
**Filtered** with the first filter that failed, and start nothing. Values
compare as text, and a value that is an object or a list only passes
**exists**. Separate **is one of** values with commas; a value can't contain
a comma or start or end with a space.

To suppress repeated deliveries, set a **Duplicate request key** template, such as
`{{headers.delivery-id}}`. The same key is ignored for seven days per task.
To combine a burst, set a **Coalesce key**, such as `{{body.id}}`, and a window
of 10–3600 seconds (120 by default). One run uses the latest body, headers,
and query when the window from the first delivery closes; later requests
do not extend it. Pending windows survive a server restart. Keys must contain
request placeholders; if any placeholder is missing, or the render is empty,
that key's rule is skipped. Clear the templates to turn dedupe off.

Duplicate and coalesced log entries share a limit of 10 per task per minute.
Additional deliveries are accepted without a log entry, and coalesced deliveries
always replace the persisted payload. Coalesced updates count toward a separate
60-per-minute validation limit; exceeding it receives HTTP 429.

On desktop and web, pick **Deliveries** from a task's menu to see recent
requests and the prompt each one produced.

If the environment is offline, the sender gets an error and nothing runs;
redeliver from the sender, such as GitHub's **Recent Deliveries**, once it is
back. To have T3 Connect keep requests instead, turn on **Hold webhooks while
offline** in **Settings → Sharing & access**. T3 Connect then stores requests to a
T3 Connect URL for up to 24 hours and delivers them when the environment
returns. Leave it off if you don't want request bodies stored outside your
machine. To skip requests that waited too long, set **Skip requests older
than** on the task.

## Defaults and inheritance

Threads contains the model and workspace for new threads. Browser controls agent browser
access. Source control & issues contains automatic pull, the default pull request merge method and text
generation. The same rows edit environment defaults or project overrides depending on the
project crumb.

The Projects category, under Code, holds the project's name, icon, actions,
checkouts and removal. Actions belong to a project: editing them creates the project's own list
on each selected environment, and reset returns to the environment's shared list. A project's
`loopy.json` actions can be imported there. When a project has several checkouts on one environment,
choose one in the scope line at the top to see or change only that checkout's settings.

Settings a repository can also declare in `loopy.json`, such as the workspace for new threads,
resolve in one order: a project override, then the environment setting, then `loopy.json`, then the
built-in default. Leave a setting on **Inherit** to let the next tier decide. Repositories that still
have a `t3.json` keep working; `loopy.json` wins when both exist.
Browser access changes apply when an agent session next starts.

New worktrees initialize git submodules recursively. If that step is slow because the repository
declares many nested submodules, set **Submodules** in **Settings → Worktrees** under Advanced (with the project
selected to override it there) to **Top level only** to stop at the ones the repository declares
itself, or **Skip** to leave them for a setup script. It resolves in the same order as the
workspace default: a `"worktreeSubmodules"` value in the `loopy.json` of the branch being checked out
applies when the project and environment are both on **Inherit**.

New worktrees check out every file. For a large repository, set `"worktreeSparsePatternsPath"` in
`loopy.json` to a repository-relative file of git sparse-checkout patterns in non-cone syntax. New
worktrees then check out only the matching files, before any other file is written. Both files are
read from the branch being checked out, so the patterns can leave out `loopy.json` and `.gitmodules`.
If the pattern file is missing, creating the worktree fails instead of checking out everything.
Submodules still follow **Submodules** above, also under excluded paths; set it to **Skip** to leave
them empty. The first sparse worktree turns on Git's `extensions.worktreeConfig` for the repository.
This needs Git 2.35 or newer.

## Models for delegated tasks

An agent that hands work to a subagent with `delegate_task` can say what kind of work it is:
implementation, testing, review, research or design. **Settings → Threads → Delegated tasks** sets the
model for each kind, such as a high-effort model for implementation and an inexpensive one for testing
and review. Turn a kind on, then pick its model and options. All start off, which uses the parent
thread's model.

What a task runs on is decided in this order:

1. A provider, model or option named for that task. The defaults then don't apply at all.
2. The project's own default for that kind. Choose the project at the top of the page to set it. Turning
   a kind off there keeps that project on the parent's model even when the environment has a default.
3. The environment's default for that kind.
4. The parent thread's model. A task with no kind, or a general one, always uses it.

The layers icon beside each kind shows which value wins before you start. Afterwards, hover a subagent,
or look at its row on mobile, to see its kind and where its model came from.

If a default can't run, because its provider is off for the project or signed out, or its model is gone,
the task is refused and the agent is told to ask you. It never moves to another model unless you set up a
[subscription reserve](#subscription-reserve). Changing a default affects new tasks only.

These defaults don't apply to tasks sent to a [linked machine](remote-access.md) or to subagents a provider
starts with its own tools. Set them on web or desktop.

## Subscription reserve

Delegated tasks can use up a subscription you need for your own work. To hold part of it back, turn on
**Settings → Threads → Subscription reserve**, set the percent to keep on each account, and add the
models you approve as fallbacks, in order. It is off until you turn it on. Turning it off keeps your
percentages and fallbacks but stops using them.

When a new task would start on an account that has your percent or less left in any limit that applies to
its model, it starts on the first fallback that has room instead. A limit whose reset time has passed
counts as full again. To see why a task moved, hover the subagent, or look at its row on mobile.

These always stay where they are:

- Tasks where a provider, model or option was named.
- Work that is already running. The reserve is checked only when a task starts, so running tasks, or
  several started together, can still use some of it.
- Tasks on an account whose usage can't be read or is more than 15 minutes old after checking again. The
  subagent then shows the usage as unknown.

A fallback is used only when its subscription reports room above its own reserve. API keys, custom
endpoints, spending caps and credits never count as room, so a task doesn't move to paid API use. When no
fallback qualifies, the task doesn't start. The agent is told the limit, when it resets and why each
fallback was skipped, and to ask you whether to wait, name a model, cancel, or change the setting.

The reserve belongs to an environment and covers every project on it. Two providers signed in to the same
account share the higher of their percentages. It doesn't cover tasks sent to a linked machine or
subagents a provider starts with its own tools. Set it on web or desktop.

## Automatic review by another provider

Have a different provider read what a delegated implementation task changed, including edits it never
committed. It is off until you approve a reviewer, one project at a time: choose the project at the top of
**Settings → Threads**, then pick a provider and model under **Automatic review**. That approval lets the
task's text and its changes go to that provider once, when the task finishes. New files are included. Files
Git ignores never are.

Only a Claude account or a [text generator](text-generation.md) can review, because they can answer without
any tools. The reviewer can't open your files, run commands, change anything, or post to a pull request, and
T3 Code never acts on what it says. It also never moves to another provider or model by itself: if the one
you approved can't be used, the task says why.

Your approval also covers the address the reviewer sends to, shown as its host and a short code. The code
changes with any part of the address, including the path. If someone edits the provider so it sends somewhere
else, nothing is shared until you approve the new address. Check the full address in **Settings →
Providers** first.

A Claude account must send straight to Anthropic to review, and its code changes with its **Binary path** and
**CLAUDE_CONFIG_DIR path**. If your Claude goes through a gateway or a cloud provider, add that address as a
text generator instead.

The result appears beside the task in the conversation on web and desktop. Select it to see each finding with
its priority and place in the code, and which snapshot of the changes was read. A result is marked **out of
date** when the task's agent changes the files again. After editing them yourself, open the result and it
checks again. Mobile shows the result's status.

To review a task yourself, select **Review changes** beside it. You see the files and choose the reviewer before
anything is sent. Use the same place to run a review again, stop one, or skip one that still waits for its task.

Some work is never reviewed automatically:

- Tasks requested before you approved a reviewer, or for anything other than implementation.
- Follow-up messages to a task, and tasks started by a bot or from a [linked machine](remote-access.md).
- Tasks written by the reviewer's own provider.
- Tasks that share a folder with their parent thread, since their changes can't be told apart. You can still
  review these yourself.

A change is read whole or not at all. Very large changes, and changes with binary files, Git LFS files,
submodules or several repositories, show as unavailable.

## Worktree location

New worktrees go in the `worktrees` folder of the T3 home directory. To put them somewhere else,
such as another drive, set **Settings → Worktrees → Worktree location** to an absolute path like
`D:\worktrees` or `~/worktrees`. The setting is per machine. Existing worktrees stay where they
are, and cleanup covers both the default folder and the custom one.

## Fast worktree checkout on macOS

Fast worktree checkout is a beta. Turn it on for each Mac in **Settings → Labs → Fast worktree
checkout**. T3 Code then keeps a few recent checkouts of each repository in the `caches` folder of
the T3 home directory. A new worktree is cloned from one of them with APFS copy-on-write, which is
about twice as fast as writing every file and makes the first `git status` in it fast as well.
Turning it off deletes the cache.

The first worktree of a repository uses Git's normal checkout and fills the cache. It needs Git 2.42
or newer. Git's normal checkout is also used for worktrees on a different drive from the T3 home
directory, sparse checkouts, repositories whose attributes use filters such as Git LFS, and
repositories whose checkout settings changed.

## Storage cleanup

Open **Settings → Worktrees → Cleanup** to enable automatic cleanup on one machine or all connected
environments. Policies are off by default and run on the server at startup, when changed, and
hourly. Offline machines keep their existing policies.

Select a project to set **Automatic worktree cleanup** to **Inherit**, **Off**, or **Custom**.
Inherit follows each machine's rules; Off keeps that project's worktrees until you remove them
manually. Custom applies separate worktree rules to the selected project or checkout. Browser
captures and log retention remain machine-wide.

Worktrees can be removed after a chosen number of inactive days, after a thread settles, after
merging, or when they have no commits beyond the default branch and their thread is settled or
archived. Set settled retention to 0 days to remove a worktree at the next cleanup after
settlement. In repositories without remotes,
unchanged-worktree cleanup compares against the branch checked out in the project workspace;
if that checkout has a detached HEAD, the worktree is kept. Only T3-managed worktrees are eligible.
Active sessions and shared worktrees prevent removal. **Keep worktrees with local changes** defaults
to **Uncommitted changes**, which protects tracked edits and untracked files but deletes ignored
files such as `.env` and build output. **Any local files** also protects ignored files other than
`node_modules`. **Edited tracked files** protects only tracked edits and allows untracked and
ignored files to be deleted. Branches and thread history stay; starting another turn recreates the checkout.
Merge cleanup requires a merged pull request whose commits are included in the remote default
branch. A squash or rebase merge on GitHub also counts when the pull request targeted the default
branch and the worktree is still at the pull request's last commit.

Enable **Delete worktrees with deleted threads** to remove safe worktrees after their last
thread is deleted, including archived threads and worktrees left by earlier deletions. The
server waits for sessions and terminals to stop and retries skipped worktrees after restart.
Existing prompts for deleting a worktree manually remain available when this policy is off.

Choose **Delete now** to run the enabled rules immediately. The latest results show which
worktrees were removed or kept and why, plus any failures. On mobile, both are in
**Settings → Maintenance**. The rules set in days, **Keep worktrees with local changes** and
project rules are changed on web or desktop.
Results also list folders in the worktree folder that no thread uses, with their sizes; cleanup never removes them, so remove them manually if you want.

The inactive and settled retention periods also apply to the folders of
[threads without a project](./thread-sidebar.md#start-without-a-project). Those folders are not
Git repositories, so their files are deleted with them and cannot be recovered; the thread stays,
and its next turn starts in a new, empty folder. A folder is kept when it has a Git repository
anywhere inside it or when its thread has an enabled scheduled task. Every file in such a folder
counts as untracked, so only **Edited tracked files** removes a folder that holds anything other
than `node_modules`; the other two rules remove only empty folders. Folders that no thread uses
are listed here too.

Browser captures and rotated logs have separate retention periods. Expired capture links stop
working. Current logs, message attachments, and browser profiles are kept.

## Project icons

Select the project and open Project to choose an icon, emoji, monogram, or image. The choice applies to
every checkout in the project group and appears on connected clients. Choose **Automatic** to let
T3 Code detect an icon again.

Choose **Monogram** in the icon picker to set one or two letters or numbers and a color.
On mobile, type one emoji, or one or two letters or numbers. Icons from the library and image
files are chosen on web or desktop.

When no image is found, web and desktop show a two-character monogram with a color
from the icon palette, derived from the saved project name. For example, `Nebula` becomes `NA`,
`Silver Orchard` becomes `SO`, and `M7 Forge` becomes `M7`.

## Keep the default branch current

In Source control & issues, enable **Automatically pull** to keep the default-branch checkout up to date
with its configured upstream. Choose an environment to set the default or a project to override it.
On mobile, use **Settings → Source control & issues** to change selected environment defaults or project overrides.

T3 Code only pulls when it can fast-forward and the checkout has no changed files, untracked files,
or local commits. It skips checkouts on another branch or without an upstream. If a checkout has
local work, resolve it yourself before automatic pulls can resume.
