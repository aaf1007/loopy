# Bots, memory and MCP connectors

In Loopy Preview, a bot gives you a familiar assistant in different conversations. You can
keep a stand-up bot’s job and preferences the same while giving it a fresh look at each
project. Each bot belongs to one host. Choose the host that can reach the services you use.

## Create Jira Scout

On desktop or web, choose **New bot** above Projects. You can also search Settings for
**Bots and connectors**. If you connect to more than one machine, check the host name
before you start.

1. Name the bot **Jira Scout**. Choose an otter or upload an image.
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

## Choose a team for a project profile

On desktop or web, open **Settings → Chat → Bots** and choose a profile under **Profile team**.
Use **Add bot** to pick existing bots by host. Move them up or down to set their order in the
sidebar and in new chats. Removing a bot from a team leaves its Home, unsent draft and other
teams intact. Teams are saved on this device.

Switching profiles keeps your current chat and draft as they are. Choose a bot explicitly in
a new chat, or choose **No bot**. **All bots** shows the full list in the sidebar and the bots
on your draft’s host in the composer. An empty team shows all bots by default.

## Talk to Scout at Home

Select Scout in **Bots** to open **Home**, your one ongoing chat with Scout. Use it like a
personal assistant: ask for today’s stand-up, plan the week or think something through
without choosing a project. Home stays under Bots instead of in your thread lists, and its
whole history is there each time you come back. A mark next to Scout shows when Home is
working or needs you.

An unsent message in Home waits there until you return, even after a reload. Deleting Home
from the menu next to its name clears its history, so Loopy always asks first. Chats you
started with Scout outside Home stay in your thread lists.

If the host has no [projectless chats](./thread-sidebar.md#start-without-a-project), start
Scout in a project instead.

## Work with Scout in a project

Threads for project work belong to their project, not to Home. To review code, use **+** on the [worktree](./thread-sidebar.md#worktrees)
you want. Choose Scout above the composer before sending your first message. Check the
branch in the header, then ask “Which tickets could this diff address?” The conversation
stays under that worktree. A second thread there sees the same files and starts with its
own history. You can choose a different bot or **No bot** for the second thread.

On mobile, tap Scout under **Bots** on the home screen to open its Home, or choose Scout in
a new thread. Use desktop or web to create bots, review memory and manage connectors.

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

## Decide what Scout remembers

Open **Memory** in a Scout chat, choose **Add note**, write one fact and check its scope
before choosing **Remember**.

| Save this                                  | Choose this scope       | Where Scout can use it                                   |
| ------------------------------------------ | ----------------------- | -------------------------------------------------------- |
| “Use three bullets for stand-up.”          | All chats with this bot | Home and every Scout chat on this host                   |
| “This project uses the APP ticket prefix.” | The project name        | Scout chats in this project, including all its worktrees |

A different bot has its own notes. Loopy keeps each conversation’s history in its thread. Ask for the current ticket status again instead of saving it as a fact.

With **Suggest memories** on, Scout can propose notes for review in Codex or Claude Code.
Read the text and scope before choosing **Remember**. You can also edit or dismiss the
suggestion. Turn off suggestions to keep notes entirely manual.

**Used last turn** marks the notes Loopy supplied to the model. Longer notes are easier to
find when the question includes a term from the note. **Forget** removes a note from future
recall. You can restore it or an earlier version from **Forgotten notes and earlier versions**.
Previous messages and information already sent to a provider remain in those conversations.
Start a new chat if you need a clean history.

## Connect a custom Jira MCP server

Use your own MCP server when Jira requires your company’s sign-in flow. The server must
already know how to sign in on the selected host. Loopy can pass credentials by
[secret reference](./secrets.md#use-a-secret-reference).

1. Open Scout’s **Connectors** and choose **Add MCP server**. Give the server a name.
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

- To revoke one tool for Scout, deselect it and save the bot. Other bots keep their grants.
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
