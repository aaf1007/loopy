# Loopy bots, memory and worktrees

**Status** — Implemented. Bots suggest what to learn. Saving without a review remains a future option.

For setup, see [Bots, memory and MCP connectors](../user/bots.md) and
[Start a thread in an existing worktree](../user/thread-sidebar.md#worktrees).

A bot is a reusable identity that a user can bring into a conversation. The bot determines
whose instructions and saved knowledge to use. The thread determines which conversation to
continue. The checkout determines which files the agent sees. Keeping those choices independent
lets a user start a second review of the same diff without bringing along the first reviewer's
assumptions.

## Bot memory across conversations

Consider Jira Scout, a bot that prepares stand-up notes. The user opens Scout at Home, then
starts two separate chats in the same Loopy worktree. Later they open it in a different project.

| Context        | Example                                            | Where it applies                                               |
| -------------- | -------------------------------------------------- | -------------------------------------------------------------- |
| Soul           | Prepare stand-up notes and flag blockers.          | Every Scout chat. Only the owner changes the bot's job.        |
| Bot memory     | I prefer three short bullets.                      | Every Scout chat in this environment, including Home.          |
| Project memory | Loopy tickets use the APP prefix.                  | Scout in this project, across its root checkout and worktrees. |
| Thread history | We ruled out a keyboard shortcut conflict.         | Only the conversation where that happened.                     |
| Live state     | The current diff and whether APP-42 is still open. | Read from the selected checkout and Jira when needed.          |

The second review sees the same uncommitted files and the APP convention. It starts with a
fresh conversation. Home has no project context. Another bot in Loopy has its own memory,
even if the two bots use the same model.

## Who owns the state?

The [environment](./01_architecture.md#ownership-boundaries) that owns the thread also owns
the bot. Web, desktop and mobile clients use the same server decisions, including over a relay.
Switching providers retains the bot's identity and saved notes. Switching environments does
not copy them. A project name, remote URL or matching folder on a second machine is insufficient
to establish identity.

```mermaid
flowchart TD
    accTitle: How Loopy prepares a bot turn
    accDescr: The host selects the current conversation and eligible notes. Tool permissions are checked separately. A suggestion becomes durable only through the memory policy.
    thread["Thread and selected checkout"] --> turn["Host prepares the turn"]
    bot["Bot profile and Soul"] --> turn
    notes[("Bot and project notes")] -->|Only matching scopes| turn
    turn --> adapter["Selected provider instance"]
    adapter -->|Tool request| grants{"Host permits this call?"}
    grants -->|Yes| mcp["Selected MCP server"]
    grants -->|No| denied["Report unavailable tool"]
    adapter -->|Suggested note| review{"Save under current policy?"}
    review -->|Approved scope and text| notes
    review -->|Dismissed| local["Leave in this conversation"]
```

### Keep knowledge outside the checkout

The [bot store](../../apps/server/src/bots/BotStore.ts) saves each Soul and note version as
Markdown under the host’s state directory. A new version gets its own directory and a
`SOUL.md` or `MEMORY.md` file. A project note carries the project ID in its metadata. A
branch change, checkpoint rollback or deleted worktree cannot rewrite that memory.

The host writes the file first and then publishes its version through a conditional SQLite
update. This order lets a stale edit fail without replacing the text a newer revision points
to. An interrupted write can leave an unreferenced file. Only revisions selected by the
database participate in recall. Edit through the profile and memory controls so the revision,
source and review status stay consistent. Backups need both the database and the Markdown files.

SQLite also owns the bot’s ID, profile, grant revisions and turn receipts. The
[thread store](./01_architecture.md#durable-intent-and-side-effects) owns conversation
history. A receipt records the profile revision and the versions of the notes supplied for
a turn. It can show what the model received, without asserting which fact influenced an answer.

### Keep chats independent of worktrees

Home reuses a [projectless thread](../user/thread-sidebar.md#start-without-a-project)
marked `bot.home`; the store keeps one per bot, archived ones included. Bots is its only list
entry: clients test the shell with `isBotHome` and leave Home out of every thread list,
including Work, unsent drafts and launching rows, while the command palette still reaches it.
A Home draft lists again once its bot's Home thread exists, for instance one sent from another
device, because Bots then opens the thread and nothing else would reach the draft.
Auto-settlement skips Home, since no list would show the settled state.
A project chat binds the bot to one ordinary thread before the first send. The sidebar groups
threads by environment, project and checkout path. A branch is a mutable label. Root threads
stay directly under the project, alongside expandable worktree rows.

The worktree’s **+** uses the [existing checkout launch path](../../packages/client-runtime/src/operations/commands.ts).
The [host](../../apps/server/src/orchestration-v2/ThreadLaunchService.ts) resolves the
folder again at send time. A rename can change the branch label without changing the files.
A moved folder must stop a stale draft before it writes in the wrong checkout. Reusing a
worktree skips provisioning, setup and automatic naming. Settling a conversation must
preserve files and services used by an independent sibling.

The bot name and otter avatar help someone recognize a conversation in Loopy's existing
sidebar. Renaming a bot or choosing a different otter leaves its ID, memory and access unchanged.

### Start project work from Home

The conversational MCP handoff launches work as an ordinary top-level thread in a project the user named, never as a
delegated child of Home. The work belongs to that project. It takes the project's model and
worktree defaults and its permission mode, capped at Home's. It has no bot binding. Only the
brief the bot writes crosses over: the new thread gets no sender, so its agent cannot read
Home, Scout's Soul or its notes. Without exactly one named project, the
[launch tool](../../apps/server/src/mcp/toolkits/project/handlers.ts) refuses and the bot asks.

Home keeps the association as the existing `thread_created` card in the run that launched
it. The card's ID derives from the launched thread, and the launch ID from Home's thread and
the agent's key. A retry after a provider restart therefore replays instead of starting a
second thread. The shell carries status and pull requests across reconnects. Web and
desktop subscribe to details only while a card has a pending question or approval, match
the shell’s request ID, and leave user-only requests in the project thread.
`thread.created.record` allows another project's thread only for a bot's Home, which has
no project of its own.

[`BotHomeReports`](../../apps/server/src/bots/BotHomeReports.ts) wakes Home once when the
launched run completes or fails, so the bot can write a short result. Each wake is a paid
bot turn. A stopped run and a run that ends while the server is down do not wake Home; the
card still shows their state. Later turns in the project thread belong to the user and
never report.

## Scope of private activity

A Lead coordinates existing threads independently of provider lineage, agent delegation
and bot identity. Editing that role cannot change the files, session or permissions of
a linked thread. Ending the role invalidates pending launches. A worker the user has
already started owns its own run.

Keep project briefs, private replies and checkout evidence outside chat history.
Publishing them as turn items would also give the provider, guest views and future
turns a copy. The checkout pilot binds a one-time request to its originating conversation
on the owning host. Only a fixed reproducer reaches the project. The result follows the
original run and the host’s evidence for a specific revision, even when someone sends
another message to that worker. This path must never trigger a second Home turn.

Google brief sources borrow the apps the user already connected to Codex, so this host never
holds a Google token. Those apps can also send mail and edit events. The
[reader](../../apps/server/src/provider/codexGoogleApps.ts) therefore calls a fixed list of
read tools on a throwaway thread and starts no turn. Codex can change accounts at any time,
and nothing announces it. A source key is derived from the Google account, and the account is
checked before and after each read, so replies and checkpoints cannot cross accounts.
A host connection identifies the account. Only the explicitly granted bot IDs may use it.
A saved connection from before per-bot access carries no grants. Removing one bot preserves
the other grants. Disconnecting the account clears all of them. Neither path grants a
provider session direct access to Google.

The [mail writer](../../apps/server/src/bots/GoogleBrief.ts) checks the account
on its own disposable connection. Approval of a reviewed envelope covers one
specific message and operation. Consume it durably before calling the writer.
A lost response leaves an uncertain receipt, even if the app restarts. Replaying
a request after a disconnect must never send a second message.

Mail is untrusted. It must never choose a project, plan or checkout. Morning reviews use the
plain sample reader and their own access version for that reason.

A worktree protects an existing checkout but cannot confine commands or credentials.
A morning review grants reads by default. The only automatic edit requires a separate,
explicit grant for the trusted sample on a development host. The host performs a
[fixed repair](../../apps/server/src/bots/checkout/PrivateFixes.ts) and offline browser
checks without starting a provider turn. The thread exists so a person can review the
result. Routing this through ordinary worker launch would give the project or provider
control of execution. An interrupted attempt consumes the claim, even across restarts,
because the host cannot assume that an interrupted write left the file unchanged.

## How memory changes

At each new turn the [bot service](../../apps/server/src/bots/BotService.ts) resolves the
current profile and checks that it’s enabled. A disabled bot keeps its history and ID.
The host checks ownership, project scope, approval and expiry **before** reading a note.
Only standing rules bypass relevance. They have separate personal and project budgets so
a long list of personal notes cannot crowd out a project rule. [Recall](../../apps/server/src/bots/BotMemory.ts)
bounds file reads and reserves space for matches in both scopes. Reviewed checks have their
own access test. Turn receipts keep version IDs and selection reasons without copying the
question or the note text.

The selected adapter receives fresh context on each turn. An existing provider session can
still contain the old instructions in its history. Supply the current revision explicitly
and respect each provider’s context limits. In particular, a single large developer
instruction can be truncated by Codex. [Split it at UTF-8 boundaries](../../apps/server/src/provider/CodexDeveloperInstructions.ts)
so the end of a long Soul is present too.

| Memory mode               | When a note becomes durable                                                      |
| ------------------------- | -------------------------------------------------------------------------------- |
| Manual                    | The user adds or edits a note in Memory.                                         |
| Ask first (default)       | The user saves directly or accepts a suggestion after seeing the text and scope. |
| Automatic (future option) | The user opts in to saving eligible facts with visible history and undo.         |

For example, “make this shorter” can be a one-off edit. Scout can offer “Use three bullets
for stand-up” for future chats. Dismissing it leaves the change in this conversation alone.
Suggest the narrowest useful scope. A project convention should never silently become a
bot-wide rule.

Editing or forgetting a note affects future retrieval, including after reconnect. The old
version stays archived and is excluded from recall. Restore returns the selected version
to its original scope and archives any newer active version.
Forgetting cannot erase text already sent to a provider or remove prior chat messages.
Starting a fresh chat avoids carrying that transcript forward.

### Learn from a result the user keeps

Keeping a passing repair can suggest one reusable check for the bot that did the work. The
suggestion is [derived](../../apps/server/src/bots/LearnedChecks.ts) each time from evidence
that still verifies. Nothing is stored until the user decides, so a stale result, a changed file
or a lost project withdraws it without cleanup.

An approved check is a note with the same versions, files and recall as other project notes, but
its [index](../../apps/server/src/bots/LearnedNotes.ts) lives beside the bot profile. A memory
edit advances the document revision for concurrent editing. Project watches and repairs remain
valid back to the last profile or access change. Older profiles start that range at their current
revision. Disabling and restoring a bot cannot reactivate its earlier grants. Writes and private
account operations still check the exact revision.

A kept result and its approved note both record the conditions they passed under: the project
folder and scripts, the bot's tool grants and the test itself. A mismatch withdraws a suggestion.
An approved note stays visible but out of recall until the user reviews the new setup and
the check passes again. The literal text to match stays with the original repair. A saved
check can fill in a new request. It never approves one.

A file check matches text. Never present it as a regression test.

## What grants access?

A saved fact, a Soul instruction or a Jira response cannot authorize a tool. The host checks
[session permissions](./04_environment-auth.md), the bot's selected tools and current connector
grants on use. Revocation must affect open and resumed sessions. A regular thread or a delegated
child does not inherit a bot's connector just because it shares the checkout. Project repairs
pin connector access off in the thread binding. The restriction survives replays, provider
changes and new grants on the profile.

Here Loopy connects **to** an MCP server. [Outside agents](../user/outside-agents.md) connect
in the other direction. A custom Jira server can keep its own sign-in flow, whether launched
as a local command or reached over HTTP. Resolve [secret references](../user/secrets.md) on the
owning host. Keep credentials out of prompts, notes, client state and logs.

For a read-only Jira bot, grant search and read tools and use credentials that cannot write.
Provider-configured tools remain independent. A request in the Soul to avoid edits offers
no enforcement.

Codex and Claude Code use Loopy’s thread-bound MCP session to list and call tools and to
suggest notes. A bot with connector grants cannot start a turn with an unsupported
[provider](./03_providers.md#honest-capabilities-and-permissions). The session gives a model
no connector administration rights. A grant names a saved server revision and a set of tool
names. The [connector client](../../apps/server/src/bots/BotConnectorClient.ts) opens a
short-lived connection on the host. The host checks the grant again after connection and
before sending a tool call. Changing the command, endpoint or secret reference invalidates
all old grants, even if the new server advertises identical tool names. Revocation prevents
future calls. It cannot retract a request that has already reached the external service.

## When to revisit these decisions

Start with small, inspectable notes. Measure how often users correct recalled facts, how often
useful notes are missed and how much prompt space memory consumes before adding semantic search
or automatic consolidation. Keep the evidence and proposed change reviewable. A successful
task alone cannot justify changing the Soul, broadening access or sharing knowledge across
projects.
