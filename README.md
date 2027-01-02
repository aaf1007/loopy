<p align="center">
  <img src="./assets/loopy/icon-192x192.png" width="80" height="80" alt="" />
</p>

<h1 align="center">Loopy</h1>

> [!IMPORTANT]
> **Development is paused as of January 2, 2027.** Loopy, Preview, Labs and Loopy Bots are no longer receiving updates or security fixes. For an actively maintained coding workspace, use [T3 Code](https://github.com/pingdotgg/t3code).
>
> The [existing releases](https://github.com/aaf1007/loopy/releases) and documentation remain available for reference. The last [Loopy Bots 0.3 source snapshot](https://github.com/aaf1007/loopy/tree/archive/loopy-bots-0.3/standalone) is a standalone Mac prototype.

<p align="center">
  <strong>Run coding agents in parallel and review their changes in one workspace.</strong>
</p>

<p align="center">
  <a href="https://github.com/aaf1007/loopy/releases/latest"><strong>Download for macOS, Windows or Linux</strong></a> ·
  <a href="#get-started">Get started</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://github.com/aaf1007/loopy/issues">Issues</a>
</p>

Loopy runs Codex, Claude Code and other agents on your machine using your existing accounts. Give each task its own Git worktree, see which agents need a decision, and review the code alongside the conversation.

![A Loopy thread asks for free shipping on orders of $50 or more, shows the test command, then opens the change to shipping.ts beside the chat.](./.github/readme/agent-review.gif)

<p align="center">
  <sub>Recorded in Loopy with a sample store and a scripted agent. The file edits and test run are real.</sub>
</p>

## Get started

1. [Download Loopy](https://github.com/aaf1007/loopy/releases/latest). Choose the DMG for Apple Silicon or Intel, the Windows x64 installer, or a Linux AppImage or Debian package.
2. Connect an agent in **Settings → Providers**. Start with [Codex](./docs/user/providers-codex.md), [Claude Code](./docs/user/providers-claude.md), [OpenCode](./docs/user/providers-opencode.md) or an [ACP agent](./docs/user/providers-acp.md).
3. Add your project folder, choose **New thread** and pick a model. Try asking it to find the tests for a feature and explain what they cover.

## Work on several tasks at once

- **Keep changes separate.** Choose **New worktree** in a [new thread](./docs/user/thread-sidebar.md) to give an agent its own branch and working directory. You can keep editing your current checkout while it works.
- **Find the next decision.** Right-click a project and choose [Open Work](./docs/user/work.md). Start with **Needs you** for questions and approvals, then check failed runs and pull requests ready to merge.
- **Pick up on another device.** [Pair over a local network or Tailscale](./docs/user/remote-access.md#pair-over-a-lan-or-private-network) to follow threads and respond from a second device while the agents keep running on the host.

## Edit the diff before you commit

Open **Changes** beside the conversation. Select the pencil to edit the working copy, switch to **File** for context, then choose **Done** to review the updated diff. Edits save automatically.

<p align="center">
  <img src="./.github/readme/edit-diff.gif" width="540" alt="Editing the shipping calculation in File view, then switching back to Diff to check the saved change" />
</p>

[Review a single turn or compare the whole branch](./docs/user/source-control.md), then commit, push and open a pull request from Loopy.

## Keep a bot for recurring work

Give a [bot](./docs/user/bots.md) a name, standing instructions and a model. Talk to it in its own Home chat, or bring it into a thread to review code. You decide what it remembers and which MCP tools it can use.

## Follow parallel agents in the sidebar

Ask Loopy to split a task between agents, each in its own worktree. Expand the agent count under the parent thread to see each branch and status. Choose **Open beside this thread** to follow a conversation without switching your checkout.

## Design a workflow (Labs)

Open **Workflows** and connect planning, implementation and review steps on a canvas. Approve a plan to move on to implementation, or send it back for revision and another review.

![Connecting project instructions, a planning agent and a review step in the workflow editor, then routing approval to implementation and revisions back to review.](./.github/readme/studio.gif)

You can [design and save a workflow](./docs/user/studio.md) right away. Running one is still in Labs. Turn on **Settings → Labs → Workflows** on the server that owns the project first. To write a workflow in code, see [TypeScript workflows](./docs/user/workflows.md).

## Currently developing

### Continue in VS Code

[Build and install the VS Code extension](./apps/vscode/README.md#universal-vsix), then pair it with your local desktop app. Select code and choose **Send to Loopy**, attach the active file, or open a checkpoint in VS Code's diff editor to see exactly what changed during a turn.

## Run from source

Install [Vite+](https://viteplus.dev/guide/), then run the following commands.

```sh
git clone -c core.longpaths=true https://github.com/aaf1007/loopy.git
cd loopy
vp i
vp run dev
```

Open the pairing URL printed in the terminal to connect your browser. For Windows checkout instructions, containers and local setup, see the [development guide](./docs/operations/00_development.md#first-checkout).

[Architecture](./docs/internals/01_architecture.md) · [Release guide](./docs/operations/06_loopy-release.md) · [Report a bug](https://github.com/aaf1007/loopy/issues/new)

## License

Loopy is an open-source fork of [T3 Code](https://github.com/pingdotgg/t3code), licensed under [MIT](./LICENSE).
