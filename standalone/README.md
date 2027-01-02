# Loopy Bots

Loopy Bots is a standalone Mac messenger. Each bot has a private conversation and a list of coding tasks. A coding task is a thread in your existing T3 Code installation. T3 owns the checkout, provider session, approvals, and transcript. You can quit Loopy Bots and continue in T3.

## Try a coding task

1. Open T3 Code and add a project. For a new worktree, use a Git repository with a commit. Make sure your coding provider works in T3.
2. Open Loopy Bots, choose **Connect T3**, then **Find T3 on this Mac**. If the local T3 CLI is missing, paste the MCP URL from T3’s **Settings → Sharing & access**.
3. Choose **Connect in browser**. Check the host and approve **Supervised** access to run tasks, or **Read only** to follow existing work. This grant covers the T3 environment, including other projects. Return to Loopy Bots.
4. Select **Bolt**, choose **New T3 task**, and pick the project. Try “Find out why hidden captions appear in the export. Add a failing test, fix the bug, and rerun that test.”
5. Check the title, instructions, coding model, and checkout. **New worktree** keeps the task separate from local edits. **Project folder** shares the current checkout. **Start in T3** starts a supervised thread and can use provider credits.
6. Choose **View thread** to read or reply inside Loopy. **Open in T3** opens T3’s own thread link. You may need to sign in to T3 in that browser. You can answer supported questions in Loopy. Review permissions and file or command approvals in T3.

To follow work you started elsewhere, choose **Link a thread**, select the project, then **Find threads**. Linking never starts a run. Replies use that thread’s existing runtime and model. Unlinking removes the local shortcut and leaves T3’s thread intact. **Stop run** asks T3 to interrupt the active run. It does not undo changes already made.

If the connection drops, Loopy retries. On an unconfirmed launch, choose **Check T3** before trying again. After signing in with a new grant, look for the existing thread in T3 and link it manually if needed. If T3’s address changes, reconnect using the new MCP URL. This build supports one T3 environment at a time.

## Use a local bot

Select the bot’s name at the top of the conversation. Add its role, private notes and face. **Find local models** lists models already installed with Ollama. Pick one and save. Loopy can use a running loopback service or start the installed Mac CLI on a private port until you quit. It does not install models or start a paid provider for private chat.

- A private message goes to the selected local model with that bot’s role, notes and recent chat. The local model has no tools for running commands, changing files or sending tasks.
- **Draft a T3 task** asks the local model to turn your next message into an editable task. It excludes the profile and previous chat. Review the result before starting it.
- To skip generation, hover over one message and use **Use message in a T3 task**. Check the text, particularly when sharing a bot reply that may quote a private note.
- With no local model selected, typing in the bot’s home chat opens a task for review. A linked thread always sends directly to T3.
- Set **Default T3 coding model** per bot when connected with supervised access. For example, pick an inexpensive model for Bolt’s routine fixes and use the task’s model picker to override it for a harder change. Model availability and billing come from T3 and the provider.

Press **⌘K** to find bots and linked threads, **⌘N** for a new task, or **⌘,** for settings. Closing the Mac window keeps Loopy running. Quit with **⌘Q**. Unsent text stays in memory while you switch chats and is discarded on quit.

## Local data and access

Loopy Bots has a separate Mac profile. It does not migrate existing Loopy Labs data or open a T3 database. Bot profiles, private messages, notes, thread IDs and titles, and unconfirmed task requests live in a user-readable JSON file in the app’s Application Support folder. The JSON is **not encrypted**. T3 transcripts are read on demand and kept in memory. The T3 access token is stored separately using Electron’s system-backed secure storage.

**Settings → Clear private chat** removes that bot’s messages. **Delete bot** also removes its notes and thread links. **T3 connection → Disconnect** clears local access, links, pending requests and T3 model preferences. It attempts to revoke the grant in T3. If the host is unreachable, revoke it in T3’s sharing settings. Private chats stay on this Mac.

## Build independently

This folder is an npm project. It can be copied out of the original repository. Use Node.js 24.12 or later and npm on macOS.

```sh
npm ci
npm run typecheck
npm test
npm start
```

Run `npm run package:mac` to build for the current Mac architecture and verify an ad hoc local signature. The app appears under `release/`. It is not notarized for distribution.

### Optional integration checks

`npm run build && node --test test/profile.e2e.ts` exercises a fresh offline profile. The stock integration checks also need a local T3 CLI and the development Replay script from a T3 source checkout, including its recorded fixtures. They use separate temporary homes, a loopback server and synthetic Git projects. Configure a Git user name and email for local fixture commits. No real coding provider is needed.

```sh
export LOOPY_TEST_T3="$HOME/.t3/bin/t3"
export LOOPY_TEST_REPLAY="/absolute/path/to/t3/apps/server/scripts/dev-replay-agent.ts"
npm run test:desktop
```

Set `LOOPY_TEST_APP` to the executable inside a packaged Loopy Bots app to exercise that binary. Run `LOOPY_TEST_MODEL=qwen2.5:3b npm run test:local` with a compatible installed Ollama model to check local chat, drafting, and the reviewed handoff. The test harness intercepts browser navigation and authorizes only the temporary host. It uses a test keychain. Real browser consent, remote hosts, and paid provider behavior require separate verification.
