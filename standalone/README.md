# Loopy Bots

Loopy Bots is a standalone Mac app for personal bots. Pick a bot, choose a model and send a message. Ask Scout to turn trip notes into an itinerary, or ask Clover to quiz you. For coding work, connect T3 Code and follow the same thread in both apps.

## Start with your subscription

Choose **Loopy**, **Bolt**, **Scout** or **Clover** on a fresh profile, or use the plus beside the bot list to make your own. Click the model below the message box. A new bot on the automatic local setting also offers **Use ChatGPT or Claude** in an empty conversation. Choose a provider, check its sign-in, pick a model and click **Use ChatGPT** or **Use Claude Code**. Each bot remembers its own choice. You can also change it under **Bot details** or **Settings**.

- **ChatGPT** uses your installed [Codex CLI](https://developers.openai.com/codex/cli/). Sign in with ChatGPT. The model list comes from Codex when available.
- **Claude Code** uses the installed [Claude Code CLI](https://code.claude.com/docs/en/setup). Sign in with Claude. The provider decides whether the account can use the selected model. A sign-in can succeed even when a request is declined.
- **Ollama** is the initial local option. **Find local models** lists models on this Mac. Loopy can use a running service on this Mac or start the installed Ollama CLI on a private port while the app is open. You can use either subscription or connect to T3 without installing Ollama.

If the agent is signed out, choose **Sign in through Codex** or **Sign in through Claude Code**. The agent opens its browser flow. If that fails, run `codex login` or `claude auth login` in Terminal and click **Check again**. If Loopy cannot find the agent, install it in a standard location such as `~/.local/bin`, `/opt/homebrew/bin` or `/usr/local/bin`. Update the agent if it rejects an option.

The installed agent handles credentials and uses its current account. Loopy checks the sign-in before each request. A subscription request can consume plan allowance or incur costs according to your provider settings. On failure, Loopy restores your draft if you haven’t started another one. Loopy never retries through a different provider or switches to an API key.

## Chat, memory and files

Open the bot’s name above the chat to switch conversations, start a new one or change settings. Open **Bot details** in the top right to see its model, memory, files, saved replies and linked T3 work.

- Say “Remember that I prefer short walks.” This saves a note across this bot’s chats. Use **Memory → Edit** in bot details to change or remove it. Ollama uses saved notes locally. Turn on **Share this bot’s saved notes** to include them in subscription replies. Sharing starts off.
- Use **+ → Attach text file** for one UTF-8 `.txt`, `.md` or `.csv` up to 12,000 characters. Click the filename in chat to reread the source. Loopy sends its text to the selected chat provider when you send the message.
- Try “Make a Friday itinerary as a Markdown file called friday-plan.md.” Open the file card, select **Revise**, and describe your change. Versions with the same name live together within the original conversation and provider. Choose a version and **Save a copy** to write it to a location you select. A model may answer with plain text instead of returning a file.
- Hover over an answer and choose **Save reply** to keep it in this bot’s **Saved replies**.
- Use **+ → Just chat** to skip automatic task suggestions and the memory shortcut for the next message.

A subscription receives the bot’s instructions, your message, and recent messages, attachments and generated files from this chat that used the same provider. Other chats and T3 transcripts stay separate. Switching providers requires confirmation before reusing an unsent draft. A failed message is excluded from later prompts. Changing logins within one provider does not split the chat history. Start a new conversation when changing accounts and check the note-sharing setting.

Ordinary chat runs with tools disabled. The bot works from what you supply. You choose what to save and when to start coding work.

## Connect T3 Code

1. Open T3 Code, add a project and set up its provider. A new worktree requires a Git repository with a commit.
2. In Loopy, choose **Apps → T3 Code → Find T3 on this Mac**. You can also paste the MCP URL from **Settings → Sharing & access** in T3.
3. Choose **Connect in browser**. Verify the host before granting access. Access covers the T3 environment, including other projects. Choose **Supervised** to start and reply to tasks, or **Read only** to follow existing threads. Return to Loopy.

Loopy connects to one T3 environment at a time. You can set a **Default T3 coding model** in each bot’s settings with supervised access. For instance, select an inexpensive model for routine changes and override it for a harder task.

## Send a coding task

Ask “Fix the export bug in Cue and add a regression test.” For a direct request, try “Start a T3 thread. Check the Cue export and add a test.” These suggestions use English phrases and can miss requests. To enter a task manually, use **+ → New T3 task** without an attached file.

Choose **Review task**. Check the project, title and full instructions before you start. Expand the **New worktree** row to check the model and checkout. **New worktree** keeps the work separate. **Project folder** shares the current checkout, including uncommitted edits. **Start in T3** launches a supervised thread and can incur provider charges.

For help writing the instructions, choose **+ → Draft a T3 task**. Your bot’s selected chat model uses only the next message to make an editable proposal. You can also hover over a message and choose **Use message in a T3 task**. Check for anything private in the text, including any notes or file contents quoted in an answer.

## Follow the work

- The **T3** button opens this bot’s linked threads. Items that need your input come first. The latest result appears in the originating conversation. Open its thread for the full history.
- The central composer stays addressed to your bot. **Message T3** sends directly to the open thread with its current model and permissions. Each conversation and thread keeps its own unsent draft until you quit.
- Answer supported questions in Loopy. Use **Open in T3** for permission requests, file and command approvals, or to review changes. **Stop run** asks T3 to interrupt work. Changes already made remain in the checkout.
- Use **Link a thread**, pick a project and choose **Find threads** to follow existing work. Linking starts no new work. Unlinking leaves the T3 thread running.
- If a launch is unconfirmed, use **Check T3** before starting again. After signing in with a new grant, look for the existing thread and link it if needed. If the host address changes, reconnect with its new MCP URL.

Press **⌘N** for a new conversation, **⇧⌘N** for a T3 task, **⌘K** to find a bot, conversation or linked thread, and **⌘,** for settings. Closing the window leaves Loopy running. Turn on notifications in **Settings** for task updates while the app is running. **⌘Q** quits Loopy.

## Local data

Bot profiles, notes, messages, attached text, file versions, saved replies, link metadata and unconfirmed task requests live in the app’s Application Support folder. **The JSON file is unencrypted.** Loopy reads T3 transcripts into memory on demand and stores the T3 grant separately with system-backed encryption. It never opens T3’s database.

Version 0.3 looks for `chats-v3.json` first. If missing, it reads `chats-v2.json` or the older `chats.json`. Changes go to `chats-v3.json`. Earlier profiles stay intact. Quit the old app before opening this version. Both use the same T3 grant. Loopy Labs data is separate.

**Settings → Clear chat** removes messages, file versions and saved replies from the current conversation. Bot notes and linked threads remain. Deleting a conversation moves linked work to the main chat. Deleting a bot also removes its notes and local links. **Apps → T3 Code → Disconnect** clears the local grant, links, records of unconfirmed requests and T3 model preferences. Work in T3 continues. It attempts to revoke the grant. If T3 is unreachable, revoke it from T3’s sharing settings.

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

The offline checks use temporary profiles, a test keychain and simulated subscription agents. They do not sign in or spend quota. The everyday chat check needs an installed Ollama chat model.

```sh
npm run test:offline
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
