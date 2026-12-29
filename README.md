<p align="center">
  <img src="./assets/loopy/icon-192x192.png" width="80" height="80" alt="" />
</p>

<h1 align="center">Loopy Labs</h1>

<p align="center">
  <strong>Get a morning brief, run coding agents in parallel and review their changes.</strong>
</p>

<p align="center">
  <a href="https://github.com/aaf1007/loopy/releases/download/labs/Loopy-Labs-arm64.dmg"><strong>Download for Apple Silicon</strong></a> ·
  <a href="https://github.com/aaf1007/loopy/releases/download/labs/Loopy-Labs-x64.dmg"><strong>Download for Intel Mac</strong></a> ·
  <a href="https://github.com/aaf1007/loopy/releases/tag/labs">Release notes</a> ·
  <a href="./docs/README.md">Docs</a>
</p>

Loopy Labs is the **public macOS beta** of Loopy. Chat with a bot in Home, send a task to a project, or work directly from your Inbox with Codex, Claude Code and other agents. Choose a separate Git worktree when you want to isolate a task’s changes.

![Loopy’s morning brief shows a checkout task awaiting approval and drafts a 3:30 PM reply because a 2:30 PM meeting would overlap with planning.](./.github/readme/labs-morning-brief.png)

_The morning brief in Loopy’s development build, using sample data. The Morning plan button shown here is development-only._

## Get started

1. Open the DMG and drag **Loopy Labs** to Applications. Labs has its own chats, settings and updates. You can keep Stable or Preview installed. Opening the same project folder in both apps still shares the files.
2. **Try a sample.** Choose **Set up Loopy → Brief me → Show example** to explore a brief before connecting any accounts.
3. **Start coding.** Connect [Codex](./docs/user/providers-codex.md), [Claude Code](./docs/user/providers-claude.md), [OpenCode](./docs/user/providers-opencode.md) or an [ACP agent](./docs/user/providers-acp.md) in **Settings → Providers**. Add a project folder and choose **New thread**. Bots are optional.

Looking for Windows, Linux or the stable Mac app? [Download Loopy Stable](https://github.com/aaf1007/loopy/releases/latest). Hosted Loopy Connect sign-in is disabled in Labs.

## From a morning brief to a code review

**See what needs you.** In [Brief me](./docs/user/bots.md#get-a-quick-brief), select projects and choose **Run once**. Add [Gmail and Google Calendar through Codex](./docs/user/bots.md#add-gmail-and-google-calendar) to catch scheduling conflicts and draft replies. The brief never sends mail or changes events. **Keep** saves a private draft on your host.

**Send a task from Home.** Try “Start a thread in Storefront to fix the free shipping calculation.” Review the project, task and access before choosing **Start thread**. Follow the result in Home, choose **Open in Code** to review the work, or **Open beside** to keep both conversations visible.

**Coordinate a bigger change.** Open a saved project thread’s menu and choose [Promote to Lead](./docs/user/thread-sidebar.md#coordinate-related-threads). Under **Lead → Assign workers**, give one worker the calculation and another the regression tests. Review and approve two or three tasks together. Each worker starts in a separate Git worktree. Use **Back to Lead** to return to the original conversation.

![A Loopy thread asks for free shipping on orders of $50 or more, shows the test command, then opens the change to shipping.ts beside the chat.](./.github/readme/agent-review.gif)

<p align="center">
  <sub>Recorded in Loopy with a sample store and a scripted agent. The file edits and test run are real.</sub>
</p>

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

## Save a check for the next repair

Choose **+** in Home, then [Fix a project](./docs/user/bots.md#fix-a-project). Describe the bug, attach a screenshot if helpful, and choose a file condition to check. Review the scope and approve one supervised run in a private worktree.

**File check passed** means the file met the text condition. Review the diff and run the relevant tests to confirm the behavior. After **Keep locally**, a bot can suggest a [reusable check](./docs/user/bots.md#save-a-check-from-a-repair) for that project. You decide whether to save it and approve each future repair.

## Design a workflow

Open **Workflows** and connect planning, implementation and review steps on a canvas. Approve a plan to move on to implementation, or send it back for revision and another review.

![Connecting project instructions, a planning agent and a review step in the workflow editor, then routing approval to implementation and revisions back to review.](./.github/readme/studio.gif)

You can [design and save a workflow](./docs/user/studio.md) right away. To run one, turn on **Settings → Labs → Workflows** on the server that owns the project first. To write a workflow in code, see [TypeScript workflows](./docs/user/workflows.md).

## Continue in VS Code

[Install the VS Code extension and pair it with your local desktop app](./apps/vscode/README.md#install-and-connect). Select code and choose **Send to Loopy**, attach the active file, or open a checkpoint in VS Code's diff editor to see exactly what changed during a turn.

## Run from source

Install [Vite+](https://viteplus.dev/guide/), then run the following commands.

```sh
git clone --branch loopy-labs -c core.longpaths=true https://github.com/aaf1007/loopy.git
cd loopy
vp i
vp run dev
```

Open the pairing URL printed in the terminal to connect your browser. For Windows checkout instructions, containers and local setup, see the [development guide](./docs/operations/00_development.md#first-checkout).

[Report a Labs bug](https://github.com/aaf1007/loopy/issues/new) · [Architecture](./docs/internals/01_architecture.md) · [Release guide](./docs/operations/06_loopy-release.md)

## License

Loopy is an open-source fork of [T3 Code](https://github.com/pingdotgg/t3code), licensed under [MIT](./LICENSE).
