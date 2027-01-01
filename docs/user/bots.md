# Bots and coding agents

Choose a **Bot** for one ongoing conversation about your day, apps and routines.
Choose a **Coding agent** to work on several tasks, each in its own project chat.
Both can remember preferences and have a team. Each belongs to one host, so choose
the computer that has the files and services you need.

## Start a conversation

On a new Mac, choose **Get started** and select a model provider for Loopy.
You can change the model later in the profile. To add someone, choose **+** at
the top of the sidebar. Pick a type, give the profile a name and optionally add
instructions.

- For a bot, choose **Create bot** to open its Home.
- For a coding agent, click **Choose project**, select or add a project and
  choose **Create agent**. Work starts when you send a message.

The sidebar shows everyone together by default. In **Settings → Appearance**,
turn on **Separate bots and coding agents** to group them. Use **Show in sidebar**
to show just one group. You can still search all chats. Choose **Both groups**
to see everyone again or turn off grouping to return to the combined list.

## Work on two tasks with one agent

Ask Bolt to fix a caption export in Cue. While it works, choose **New chat**
under Bolt, pick Cue again and name the chat “Player shortcuts”. You can also
pick a different project. Select either chat under Bolt to return to its
messages, draft and changes. Choose **Projects** to work without a bot.

New coding chats use separate working copies by default. To use existing edits,
expand the working copy description before you create the chat and choose
**Shared checkout**. [Chats sharing a checkout](./thread-sidebar.md#worktrees)
see the same files and take turns editing them.

In a coding chat, open **+ → Changes** to review the diff and **Tests** to see
what ran. On Mac, **⌘J** opens the terminal below the conversation in that chat’s
working copy. Press it again to hide the drawer. The shell keeps running while
the drawer is hidden. If you changed the shortcut, use **+ → Terminal**.

When the conversation gets long, Bolt can continue in a fresh session in the
same chat. Expand **Fresh session · Automatic** to see what carried over.
To choose the handoff yourself, open **+ → Continue fresh**, review or edit
the summary and choose **Start fresh session**.

## Give a bot or agent a team

Open **+ → Create a team** in the lead’s chat, then **Add teammate**. Choose
a bot or coding agent, name it and describe its job. If you add Scout to both
Loopy and Bolt, each Scout has its own chats and memory. To talk to a teammate
outside an assignment, open **Team** and choose the chat beside their name.

With **Automatic delegation** on, a coding agent can split independent work
between teammates or start a temporary subagent. Open **What’s shared?** on
the assignment to see what went to each worker. Use **Stop** for one assignment
or **Stop all** for the group. Open a stopped assignment to **Resume** it.
You can turn off automatic delegation in the coding agent’s profile.

Choose **Chat** beside a worker to ask about that assignment. “What have you
found?” asks for progress. “Also test a frame with no captions” asks for a new
check if the worker can accept instructions. The lead gets the work result.
The rest of your conversation stays private. To pass along one answer, choose
**Share with Bolt**, edit the message and choose **Share message**.

## Get a quick brief

Open Loopy or another bot on desktop or web. Choose **+ → Routine → Brief me**
in Home or search for **Brief me** in the command palette. Select projects
on this host and choose **Run once**. With nothing selected, **Show example** opens a
sample. The brief reads status without starting a chat turn or a worker. Open a decision
to answer it in the original thread. Choose **Refresh** for an updated snapshot, or
**Change sources** to remove projects. **Open Work** shows the full work list.

Where available, choose **Use selected text or drafts** to paste a message. Expand the
message to edit a reply. **Keep** saves it privately on this host. Leave the text box
empty on your next visit to find saved replies. **Copy** puts a reply on your clipboard.
**Discard** removes your saved copy. Pasted messages stay private.

For a weekday update, open the bot’s **Details → Routines → Morning brief**.
Choose sources and a time on the host computer. Check the time zone and next
run before saving. Reopen the same panel to pause, change or remove the brief.

### Ask about specific sources

On desktop or web, choose **+ → Routine → Research** in Home. Enter a question
and paste up to three named excerpts. Choose **Preview** to review the model
and the exact text it will receive. **Share & start** makes one model request
using those excerpts. It doesn’t search the web.

Open **Sources** to compare the answer with the original text and see what the
model left uncited. You can also review sources or stop the request on a paired
phone.

### Add Gmail and Google Calendar

A brief can include your Inbox and today’s events from your primary calendar. First connect
Gmail or Google Calendar in the Codex app and sign in to Codex on the host.
In your bot’s **Apps** tab, check the account and allow access for this bot.
Gmail has separate switches for saving drafts and sending. Enable only the
actions you want to review. A different bot needs its own access.

For a quick look, choose **Summarize my inbox** or **What’s on my calendar?** in
a new Home conversation. The inbox shows the last 24 hours. Checking here won’t
mark anything as read or advance the starting point of your next brief.

To include projects or review saved replies, open **Brief me**.

1. Choose **Check Google access** to see which accounts Codex can reach.
2. Select Gmail, Google Calendar or both and choose **Connect selected**.
3. Select any projects to include and choose **Run once**. If a checked account isn't
   connected yet, connect it or uncheck it first. **Clear selection** unchecks all
   sources without disconnecting the accounts.

A brief reads the selected sources without sending mail, changing events or
sharing the results with a model. If Codex signs out or changes accounts, the next check
shows **Access denied** on your connected devices. Loopy hides replies from the
original mailbox and leaves other accounts alone. Open **Apps**, choose the
affected account, then choose **Check Google access** after signing back in.
You can also remove this bot’s access while signed out. On your phone, clear
a stale selection before running a brief with the remaining accounts.

Use **Change sources** to adjust the brief while keeping unsaved edits in the open
panel. Select the original mailbox and run the brief again to continue editing.
Choose **Keep** before leaving if you want a reply to survive closing the brief.
If the message has left your Inbox, review the text and copy it before closing.

**Disconnect** stops Loopy from reading that source. It leaves the connection in Codex alone.
Replies you kept stay on this host and come back if you reconnect the same account, so
discard them first if you want them gone. This works with your default Codex setup on
desktop and web.

Check the account, time zone and calendar coverage before using a suggested time.
If the calendar or the way a device displays the time changes, Loopy can ask you
to check the time again. You may see this once after an update.

### Review an email

In the inbox preview, choose **Draft a reply**. Start with the suggested text or
edit it. The draft stays on this host. Choosing a team or coding agent starts a
separate request with no email attached.

With Gmail access for this bot, choose **Review email**. Enter one recipient and
a subject. This creates a new email, so it won’t quote the original message or
join its thread. Check the sender, recipient and text on the card in chat.

- **Save in Gmail** creates a draft in that mailbox. **Send email** sends the message.
  Each action requires its own approval.
- **Edit** lets you revise the message before approving it. **Don’t send** or
  **Discard** cancels the proposal. **Restore draft** brings back the text.
- If the account or source message changed, refresh the inbox and review again.
  If Loopy can’t confirm the result, check Sent or Drafts in Gmail before trying
  again. Loopy won’t automatically repeat the action.

### Review work on your phone

Pair the phone with the host that owns the bot. In **Chats**, open its Home, tap
**Brief me** and select the projects and connected sources to read. Connect accounts
on your computer first. Open a message to edit a private reply. **Keep** saves it on
that host. A typed edit can survive an interruption while the brief stays open.
Save it before leaving the sheet. If another device kept a different reply, compare
the versions before choosing one.

For a reply you prepared for review on the Mac, check the sender, recipient,
subject and text on the phone before you choose **Send email** or **Save in Gmail**.
**Edit** opens a private draft. Keeping the edit clears the old approval, so you’ll
need to review it again on the Mac. If the account, permissions or conversation
change, refresh and check the details again.

If delivery is uncertain, check Sent or Drafts in Gmail before trying again.
**Dismiss** removes just the receipt in Loopy. It leaves Gmail untouched.

If you’re in an empty Home when another device sends the first message, your
phone follows the conversation. If you’ve already typed something, **Move draft to chat**
brings it along without sending it. If both drafts have content, **Open chat**
leaves your original draft in **Unsent**.

Open **Lead** in a promoted chat to see which linked thread needs you. Follow the
request to answer it there. In Home, **Open in Code** opens the worker that handled
the request. Use Back to return to the conversation. On a checkout result, choose
**Try checkout** to compare Before and Now. **Stop** asks the host to interrupt
ongoing work and leaves the worktree in place.

If another device approved a job, its receipt may show the kind of device that
reported the approval. That label can’t tell you who tapped it. If the connection
drops, reconnect to confirm the result before acting again.

Share a screenshot to Loopy and check the destination project before continuing.
The attachment can upload to the selected host while you’re drafting. Nothing is
sent to a worker until you send the message or approve the request. Backing out
of the project picker leaves the image on the phone. Return to Chats to resume
or discard it. When an import already belongs to a draft, return to that project.

### Try a Morning plan with test data

On a supported test host, open **Morning plan** from Home or a Lead on your computer.
Choose a project, a sample support queue and a time zone. You can also add a sample
calendar. Choose **Review plan** and check the folder and starting commit.
**Save read-only plan** lets you open a brief on demand. Each private fix then needs
its own approval.

The guest checkout sample can also offer **Prepare one private fix each morning**.
Select it and choose **Enable morning preparation** to grant access for seven days.
Keep the host awake. Starting at 7:30 AM in the chosen time zone, it can try the
matching report with the nearest deadline. It gets one attempt, at most two minutes,
and must finish by 7:50 AM. The 8 AM brief shows the result or explains a missed
or interrupted check. Loopy doesn’t retry an interrupted attempt automatically.

The host can edit only the sample shipping rule in a private worktree and test it
offline. It uses no model, runs no project scripts, sends no replies and publishes
no code. Real mail and calendar accounts can’t start this work.

**Pause** interrupts preparation and clears the latest brief. Resume from your
computer. **Revoke** ends the plan permanently. You can also pause or revoke
automatic preparation from the same Home or Lead on your paired phone.
Existing work stays in its worktree.

## Create Jira Scout

For more control when creating a bot, open **All settings** from the **…** menu
in Settings. Search for **Bots and connectors** and choose **New bot** beside
the host you want.

1. Name the bot **Jira Scout**. Choose a pixel mascot or upload an image.
2. Choose the model for new chats. If the model offers effort levels, choose one beside it.
   To use a connector, pick **Codex** or **Claude Code**.
3. Write a **Soul**. These are standing instructions for every conversation with Scout.
   Try this for a daily update.

   > Prepare up to three stand-up bullets. Link Jira tickets and flag blockers first.
   > When I ask about code, compare the current diff to the tickets. Label uncertain
   > matches. Ask before making any changes.

4. Choose **Create bot**. You can add a connector now or come back later.

The Soul can describe a job and the style of the answer. Tool access is a separate choice.
Never paste a password, token or private key into the Soul or a note.

## Talk to Scout at Home

Select Scout in the sidebar to open **Home**, your ongoing chat with Scout. Ask for
today’s stand-up, plan the week or think something through without choosing a project.
Your history is there each time you come back. A mark next to Scout shows when Home
is working or needs you.

An unsent message in Home waits there until you return, even after a reload. Deleting Home
from the menu next to its name clears its history, so Loopy always asks first. Chats you
started with Scout outside Home stay in your thread lists.

If the host has no [projectless chats](./thread-sidebar.md#start-without-a-project), start
Scout in a project instead.

## Work with Scout in a project

Threads for project work belong to their project, not to Home. To review code, use **+** on the [worktree](./thread-sidebar.md#worktrees)
you want. Choose Scout in the composer before sending your first message. Check the
branch in the header, then ask “Which tickets could this diff address?” The conversation
stays under that worktree. A second thread there sees the same files and starts with its
own history. You can choose a different bot or **No bot** for the second thread.

On mobile, tap Scout in **Chats** to open its Home, or choose Scout in
a new thread. Use desktop or web to create bots, review memory and manage connectors.

### Ask a coding agent

In a personal bot chat, open **+ → Ask a coding agent**. Choose a coding agent
and a project on the same host, then type just the task you want to share. Your
conversation, unsent draft, attachments and connected apps stay with your bot.
The agent uses its own model or the project default. When using the default, you
can change the model for this request.

Choose **Review request**. Check the agent, project, model and starting commit.
**Approve once** starts one supervised run in a private working copy. **Decline**
leaves the project alone. Open the result from either chat to inspect the work.

### Start project work from Home

Ask “Can we plan the next Loopy release?” and Scout works through the plan with you
in Home. If the work needs a separate thread, Scout asks before starting one.

To send work directly to a project, say “Start a thread in loopy to fix the flaky login
test.” Review the project, access level and task in the approval card. Choose **Start thread**
to approve that launch once. Declining or leaving the request unanswered creates no thread.
After approval, Home shows the new thread’s status. The thread uses the project’s model and permissions, limited by Home’s
permissions. Scout sends the task and keeps its Soul, notes and Home chat private.

The card can show the first question or the reason for an approval. Open the project thread
to respond. Requests for secrets stay in the project thread. When the run finishes or fails,
Scout uses another turn to send a short result with links to the thread and any pull request.

If you don’t name a project, or the request could fit more than one, Scout asks which
project to use. To work with Scout inside a project instead, start it there as above.

### Send work to another project

From a coding chat, ask Bolt to start a thread in another project on the same host.
Before choosing **Start thread**, check the destination, task, attached files, model,
access level and working copy. Expand **Project folder** to check a long path.
If two projects have the same name, Loopy shows the full path automatically.
**Decline** leaves the destination alone.

Only the reviewed task and its listed files go to the other project. Your chat,
draft and bot connections stay with Bolt. Open the result to see the work.
On desktop, **Open beside** keeps both chats in view when there’s room.
Return to Bolt to pick up your draft. Reopening the result won’t run it again.

### Fix a project

On desktop or web, choose **+ → Routine → Fix a project** in Home.
In a [Lead](./thread-sidebar.md#coordinate-related-threads), use **More Lead actions**.
Choose a Git project, describe the problem and optionally attach a screenshot. Choose a
coding bot or use **No bot** to pick a signed-in Codex or Claude model.

For a result you can check independently, select **Check a file**. For example, if the
receipt shows the wrong heading, ask that `src/receipt.ts` contain `Order total`.
Pick a tracked text file with no local edits. The condition must fail on the starting
commit. Loopy matches the exact characters anywhere in the file, including in comments.

**Review request** saves the report and screenshot on the host. Check the project, model,
starting commit and expiry. **Decline** cancels the request. Only **Approve once** sends
the report and screenshot to the worker. It starts one supervised run in a new worktree,
leaving uncommitted edits out. Your provider may charge for that work.

Follow the result here, use **Open in Code** to answer a question or choose **Stop** to
interrupt the run. When it finishes, choose **Check file** to test the condition in the
worker’s worktree. **Run complete** means the worker finished. **File check passed**
means Loopy found the expected text condition at the time shown. Use **Recheck**
after the file changes. Review the diff and test the behavior before using the fix.
To remember the check for next time, see [Save a check from a repair](#save-a-check-from-a-repair).

Completing a Lead goal can hide a private worker's details while the worker is still
running. Use **Stop** to interrupt it. Stopping or dismissing the card leaves the
worktree on disk.

### Get a daily project update

Choose **Daily check** in the same menu. Select one project and optionally add a file
condition. Choose **Review daily check** to see the host, time zone and end time.
Choose **Start daily check** within ten minutes or **Decline**. Each Home or Lead can
have one check at a time.

For one week Loopy reports project thread activity here at 8 AM, including weekends.
Leave the host running. If it wakes late, it can still deliver that day’s report. The
optional file check runs between 7:30 and 7:50 AM on the project’s current branch.
Loopy skips a locally changed file or a missed window. Each read gets one attempt
of up to 20 seconds per day. No model runs, code edits or Google reads are included.

Open a thread from the report to follow up. A failed file check can start a repair
request for you to review. **Dismiss** on the report clears just that update. Reopen
**Daily check** to pause, resume or revoke the assignment. Pausing clears the current
report. If the project or your access changes, check the status before setting up a new one.

### Try a private checkout fix

On a test host with the guest checkout sample, choose **Checkout demo** in a new Home.
In an ongoing chat or a project draft, open **Chat tools** with **+** to find it.
In a Lead, open **More Lead actions**. Describe the problem or attach a screenshot, then confirm
whether a guest saw a $55 total on a $50 order. Only the confirmed test steps go to
the worker. You can select an eligible coding bot or leave **No bot** selected.

Choose **Review request** to check the host, project, starting commit and limits.
**Approve once** starts a separate worktree and keeps you in the chat. **Check only**
leaves the code untouched. To cancel a run, choose **Stop**. Existing edits stay on disk.

Use **Try checkout** to compare the recorded failure and current behavior. **Open in
Code** takes you to the worker. When both conversations are saved, ungrouped and
fit together, **Open beside** can put them side by side. Use the back arrow in the
worker’s header to return to the original conversation, even after more coding turns.

If checkout results stop updating while the chat stays connected, choose **Retry**
to restore the results without resubmitting your report. Changes to the tested files
require a fresh check. **Keep locally** leaves the patch in the worktree without
committing or publishing it.

## Decide what Scout remembers

Select Scout’s name and open **Memory**, or choose **+ → Memory** in the chat.
Choose **Add memory**, write one fact, check where it applies and choose **Save memory**.
For more options, open **Edit profile → Memory** and choose **Add note**.
On a team, a coding agent’s notes belong to one project. A bot’s notes stay with
that teammate across its conversations.

| Save this                                  | Choose this scope       | Where Scout can use it                                   |
| ------------------------------------------ | ----------------------- | -------------------------------------------------------- |
| “Use three bullets for stand-up.”          | All chats with this bot | Home and every Scout chat on this host                   |
| “This project uses the APP ticket prefix.” | The project name        | Scout chats in this project, including all its worktrees |

A different bot has its own notes. Loopy keeps each conversation’s history in its thread. Ask for the current ticket status again instead of saving it as a fact.

With **Suggest memories** on, try “Remember that the ticket prefix is APP.” In a direct
chat, Loopy recognizes short English requests starting with “Remember that”, “Remember:”
or “I prefer” across providers. It quotes the fact for review and links to the source chat.
Codex and Claude Code can also propose notes. **From your message** distinguishes a
direct request from a suggestion by the bot. Use **Add note** if a request is skipped.

Read the text and scope before choosing **Remember**. You can also edit or dismiss the
suggestion. When a suggestion appears to change a saved fact, compare the two. Choose
**Keep both** or **Replace saved note**. Replacing keeps the original rule settings,
aliases and expiry. To undo it, restore the earlier version. Loopy can miss conflicts,
so check the other saved notes if a fact has changed.

Turn off suggestions to keep notes entirely manual. Leave passwords and other credentials
out of messages and notes.

Open a saved note to see **Included last turn** and why Loopy selected it. The label shows
what Loopy added to the context. It can’t tell you which facts influenced the answer.

On desktop or web, open the full note editor to add **Search aliases**. For example,
add “closed captions” to a note about subtitles so that either phrase can bring it up.
Turn on **Always include this note** for a rule Scout should see on every turn in scope.
You can keep four such rules per scope, each up to 600 characters.

For temporary information, choose an expiry in your device’s local time. After that
instant, the note stays visible with an **Expired** label and stops appearing in new
turns. Edit it to clear the date or set a later one.

By default Loopy looks for matching words. In the bot’s **Memory** settings, turn on
**Local memory search** to look for similar meanings in English when no words match
or a single shared word could mean different things. If an important note gets missed,
add a specific search alias or make it a standing rule.
The first download on that host is about 30 MB. Search runs on the host. Bots can share
the downloaded model, but each one searches only its own notes. If the model is unavailable,
Loopy still searches by text. Turn the setting off to use text alone.

**Forget** removes a note from future recall. You can restore it or an earlier version
from **Forgotten notes and earlier versions**. To discard one version permanently, open
that list on desktop or web and choose **Delete** beside the version. Check its text
and scope before confirming. This deletes only that saved version on the selected host.
Previous messages and information already sent to a provider remain in those conversations.
Start a new chat if you need a clean history.

### Save a check from a repair

After **File check passed**, choose **Keep locally** to mark that version as the one you
want. The patch stays in its worktree. If a bot did the work, Loopy can then suggest a
reusable check. In a Lead repair without a bot, there is no bot to remember it.

Check the bot, project and last pass, edit the wording, then choose **Save check** or
**Don’t save**. Loopy blocks shell symbols, web links and email addresses, but it can’t spot
every command or customer detail, so read the wording first. Your bug report and screenshot are never copied into the check.

On desktop or web, open the bot’s **Memory** to edit, forget or restore a check, or turn
off suggestions. **Check project file** looks for the text in your project folder without
starting a worker. A check can pass in the private worktree and fail in your project
until you bring the fix across. A text match alone can’t tell you whether the project works.

A saved check applies to one bot in one project. In **Fix a project**, choose
**Use a saved check** to fill in the file condition. You still review and approve each
request. If the folder, project scripts or bot tools change, Scout stops using the
check. Choose **Review setup** and then **Check and use again**. It returns to use
only after a new pass.
For a checkout demo, keep a new passing result instead.

To stop Scout using all saved notes and checks for one project, choose **Forget project**,
check the folder, then **Review items** and **Forget saved items**. Restore individual items
from history. Other projects and bot-wide notes stay as they are. If you forget notes, you
may have to review pending approvals for this bot again, even in other projects.

## Connect a custom Jira MCP server

Use your own MCP server when Jira requires your company’s sign-in flow. The server must
already know how to sign in on the selected host. Loopy can pass credentials by
[secret reference](./secrets.md#use-a-secret-reference).

1. In Scout’s chat, choose **Manage apps** and **Jira**, then **Add MCP server**.
   Give the server a name that identifies the account. If you started in **Connectors**,
   pick **Jira** under **App** so it appears in the same place.
2. Pick the transport your server supports.

   - **Local command** runs on the host. Enter the executable and put each argument on
     its own line. For a Node script, use the path to Node as the command and the full
     path to the script as one argument. Only confirm a command you trust.
   - **Streamable HTTP** uses an HTTPS endpoint. HTTP is also available for a server on
     localhost. Leave credentials and query parameters out of the URL.

3. If the server needs a credential, choose a secret provider and enter its reference.
   A local command gets an environment variable such as `JIRA_TOKEN`. HTTP gets a header
   such as `Authorization`. Choose **Add Bearer prefix** only if the server expects it.
4. Choose **Test connection**. Check the tools the server offers, then **Save server**.
   This makes the server available for configuration on this host.
5. Select only the tools Scout needs, such as search and read. **Save changes** on Scout
   to grant access. Try “Find my open tickets and tell me what’s blocked.” Check the tool
   call and its result before relying on the summary.

For read-only work, use a read-only Jira account or a server that refuses writes.
Tools configured directly in your provider are independent of these settings.

## Change or revoke access

- Open **Manage apps**, choose the app, and check the host and server name. If you have
  multiple servers for the same app, switch between them using the server name. Select
  the tools Scout can use and choose **Save access**. Enabled tools can run without
  another prompt. Turn off all the tools and confirm removal to revoke access to that
  server for Scout. Other bots and servers keep their grants.
- To replace a command, endpoint or credential reference, edit and save the server.
  Review and grant its tools again for each bot. **Disconnect for all bots** removes the
  server from this host.
- To pause Scout, choose **Disable bot**. Your conversations stay readable. **Restore bot**
  lets you continue using the same profile and saved notes.

A changed Soul takes effect on the next turn. A changed model or effort applies to chats
you start afterwards. An open chat, including Home, keeps the model and effort shown in its
composer. If the editor reports that another device changed the profile, reload and check
the latest version before editing again.

## When a tool is missing

Check that you’re in a chat with the intended bot, using Codex or Claude Code on the
correct host. Open **Connectors**, check the saved selection and test the server again.
If sign-in is required, renew it on the host or check the secret reference. If the server
changed, review its new tool list before granting access. A regular thread or a delegated
agent does not inherit Scout’s connector by working in the same folder.

Looking to control Loopy from a separate agent instead? See
[Outside agents](./outside-agents.md).
