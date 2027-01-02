# Loopy Bots

Loopy Bots is a standalone Mac messenger. Chat with a personal bot, then bring in T3 Code when you need coding work. T3 owns the project, checkout, coding session, approvals and transcript. You can quit Loopy and keep working in T3.

## Start a conversation

Pick **Loopy**, **Bolt**, **Scout** or **Clover** on a fresh profile, or use the plus beside the bot list to make your own. Open the bot’s name above the chat to switch conversations, start a new one, see saved replies or change its settings.

Ordinary replies use an installed Ollama chat model. **Automatic on this Mac** picks a local model. To choose one, open **Bot settings → Find local models**, select a model and save. Loopy uses a running loopback service or starts the installed Ollama CLI on a private port while the app is open. Install a model in Ollama first if the list is empty. You can connect to T3 and launch tasks without Ollama.

- Try “Remember that I prefer short bullet points.” The note is available in this bot’s other conversations. Review or remove it in **Bot settings → Private notes**.
- Use **+ → Attach text file** for one UTF-8 `.txt`, `.md` or `.csv` up to 12,000 characters. Ask a question about it. Click the filename in chat to reread the source.
- Hover over a local reply and choose **Save reply**. Open **Saved replies** from the bot’s name to find it and return to the conversation.
- Use **+ → Just chat** to send the next message to the local model without a task suggestion or memory shortcut.

The model uses the bot’s instructions, notes and recent messages from the current conversation. It cannot run commands, read your project or launch a T3 task. A T3 thread’s transcript stays separate.

## Connect T3 Code

1. Open T3 Code, add a project and set up its provider. A new worktree requires a Git repository with a commit.
2. In Loopy, choose **Apps → T3 Code → Find T3 on this Mac**. You can also paste the MCP URL from **Settings → Sharing & access** in T3.
3. Choose **Connect in browser**. Verify the host before granting access. Access covers the T3 environment, including other projects. Choose **Supervised** to start and reply to tasks, or **Read only** to follow existing threads. Return to Loopy.

Loopy connects to one T3 environment at a time. You can set a **Default T3 coding model** in each bot’s settings with supervised access. For instance, select an inexpensive model for routine changes and override it for a harder task.

## Send a coding task

Ask “Fix the export bug in Cue and add a regression test.” For a direct request, try “Start a T3 thread. Check the Cue export and add a test.” These suggestions use English phrases and can miss requests. To enter a task manually, use **+ → New T3 task** without an attached file.

Choose **Review task**. Check the project, title and full instructions before you start. Expand the **New worktree** row to check the model and checkout. **New worktree** keeps the work separate. **Project folder** shares the current checkout, including uncommitted edits. **Start in T3** launches a supervised thread and can incur provider charges.

For help writing the instructions, choose **+ → Draft a T3 task**. The local model uses only the next message to make an editable proposal. You can also hover over a message and choose **Use message in a T3 task**. Check for anything private in the text, including any notes or file contents quoted in an answer.

## Follow the work

- The **T3** button opens this bot’s linked threads. Items that need your input come first. The latest result appears in the originating conversation. Open its thread for the full history.
- The central composer stays addressed to your bot. **Message T3** sends directly to the open thread with its current model and permissions. Each conversation and thread keeps its own unsent draft until you quit.
- Answer supported questions in Loopy. Use **Open in T3** for permission requests, file and command approvals, or to review changes. **Stop run** asks T3 to interrupt work. Changes already made remain in the checkout.
- Use **Link a thread**, pick a project and choose **Find threads** to follow existing work. Linking starts no new work. Unlinking leaves the T3 thread running.
- If a launch is unconfirmed, use **Check T3** before starting again. After signing in with a new grant, look for the existing thread and link it if needed. If the host address changes, reconnect with its new MCP URL.

Press **⌘N** for a new conversation, **⇧⌘N** for a T3 task, **⌘K** to find a bot, conversation or linked thread, and **⌘,** for settings. Closing the window leaves Loopy running. Turn on notifications in **Settings** for task updates while the app is running. **⌘Q** quits Loopy.

## Local data

Bot profiles, notes, messages, attached text, saved replies, link metadata and unconfirmed task requests live in the app’s Application Support folder. **The JSON file is unencrypted.** Loopy reads T3 transcripts into memory on demand and stores the T3 grant separately with system-backed encryption. It never opens T3’s database.

Version 0.2 reads the 0.1 profile on first use and saves changes to `chats-v2.json`. The earlier `chats.json` stays intact. Both versions use the same T3 grant, so quit the old version before opening this one. Loopy Labs data is separate.

**Settings → Clear private chat** removes messages and saved replies from the current conversation. Bot notes and linked threads remain. Deleting a conversation moves linked work to the main chat. Deleting a bot also removes its notes and local links. **Apps → T3 Code → Disconnect** clears the local grant, links, records of unconfirmed requests and T3 model preferences. Work in T3 continues. It attempts to revoke the grant. If T3 is unreachable, revoke it from T3’s sharing settings.

## Build independently

This folder is a standalone npm project. Use Node.js 24.12 or later and npm on macOS.

```sh
npm ci
npm run typecheck
npm test
npm start
```

Run `npm run package:mac` to build for this Mac’s architecture under `release/` and verify an ad hoc signature. Distribution requires separate signing and notarization.

### Optional integration checks

The offline checks use a temporary profile and a test keychain. The everyday chat check needs an installed Ollama chat model.

```sh
npm run build
node --test test/profile.e2e.ts test/conversations.e2e.ts test/panel.e2e.ts
npm run test:everyday
```

The stock T3 checks require the T3 CLI, a development Replay script with its fixtures, and a Git user name and email for temporary repository commits. They use temporary homes and a loopback host. The harness intercepts browser navigation and authorizes only the test host. Set `LOOPY_TEST_APP` to the executable inside a packaged app to check that binary.

```sh
export LOOPY_TEST_T3="$HOME/.t3/bin/t3"
export LOOPY_TEST_REPLAY="/absolute/path/to/t3/apps/server/scripts/dev-replay-agent.ts"
npm run test:desktop
```

For the local drafting and live T3 reply checks, select an installed Ollama model. The last check also needs the Pi CLI. It runs with tools disabled in the temporary T3 environment.

```sh
export LOOPY_TEST_MODEL=qwen2.5:3b
npm run test:local
export LOOPY_TEST_PI="$(command -v pi)"
npm run test:pi
```
