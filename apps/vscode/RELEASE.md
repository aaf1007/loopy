# VS Code release checks

## Development fixture

From the repository root with the pinned Node and Vite+ toolchain installed, run the following in a POSIX shell.

```sh
vp i --frozen-lockfile
cd apps/vscode
vp run fixture
profile=$(mktemp -d)
code --new-window --user-data-dir "$profile/data" --extensions-dir "$profile/extensions" \
  --extensionDevelopmentPath="$PWD" "$PWD"
```

Trust only a checkout you know. Run **Open Loopy** to try the sample conversations. The development fixture has no connection to the server and stays out of the VSIX.

## Universal VSIX

Run the following from this directory. Install the resulting VSIX in a fresh profile to exercise pairing.

```sh
vp run typecheck
vp run test
TZ=UTC SOURCE_DATE_EPOCH="$(git log -1 --format=%ct)" vp run package
profile=$(mktemp -d)
code --user-data-dir "$profile/data" --extensions-dir "$profile/extensions" --install-extension "$PWD/dist/loopy.vsix"
code --new-window --user-data-dir "$profile/data" --extensions-dir "$profile/extensions" "$PWD"
```

## Candidate verification

Use a disposable local server, trusted test repository, sibling worktree and separate VS Code profiles. Create pairing codes only for these test clients. An isolated VS Code profile alone does not isolate the server. The extension looks in the current user's default Loopy home. For automated runs, start both programs with a temporary home directory and use VS Code's in-memory secret storage. Never copy a live credential or reset a user's keychain.

1. Install the previous VSIX, upgrade in place and confirm one installed version with the same extension identifier. Also test a fresh install. Confirm Restricted Mode does not activate the extension.
2. Pair one client with View environment. Pair the other with View environment and Operate tasks. Confirm both see the same project. The reader must be unable to send or approve.
3. Select code and attach it with the editor shortcut while the sidebar is hidden. Confirm focus enters the composer. Use Shift+Enter for a newline, Enter to send and the keyboard to approve a disposable edit. Compare both sides of the native diff to the original and edited files.
4. Confirm another client sees the resolved approval. Hide the sidebar, finish a turn from another client and reopen it. Verify the result appears once. Open a sibling worktree and verify only its conversations appear. Check the Spanish display language and high contrast with a long folder name.
5. Scroll through a long conversation, jump to the latest message, interrupt a turn and enter a draft. Restart the test server on another port. Retry and check that the draft is restored without sending. Hide and show the sidebar repeatedly. The controller tests assert zero shell and thread subscriptions while hidden and one of each on return.
6. Disconnect and uninstall. Verify the other session can still read history. Revoke any remaining test sessions and close the isolated processes.

### Automated desktop and editor check

On Linux, extract VS Code 1.105.0 and 1.107.1 into separate directories for the host architecture. The test runs the minimum supported editor, 1.105.0. Use the 1.107.1 CLI for extension management because the [older CLI can crash during shutdown](https://github.com/microsoft/vscode/issues/256031). Install Git, Xvfb, D-Bus and the system libraries required by Electron. Run these commands from the repository root with the paths to both installations.

```sh
vp run --filter loopy-vscode package
vp run --filter @t3tools/desktop ensure:electron
vp run build:desktop:bundle
electron=$(node -p "require('./apps/desktop/node_modules/electron')")
dbus-run-session -- xvfb-run -a -s "-screen 0 1512x960x24" \
  node scripts/verify-vscode.ts --electron "$electron" \
    --code-dir /path/to/vscode-1.105.0 --code-cli /path/to/vscode-1.107.1/bin/code
```

The check creates a temporary home, Git repository and editor profile. It opens the bundled Loopy desktop app, installs the packaged VSIX and pairs the editor with that app's server. Replay supplies deterministic responses without a provider account.

1. Start a conversation on desktop. Hide the sidebar, continue the conversation on desktop and check that each reply appears once on return.
2. Start a question in VS Code. Preserve an unsent choice across a hide and reopen. Answer on desktop while the sidebar is hidden and confirm the submitted answer replaces the draft.
3. Send a selection with the editor shortcut. Check the pending approval on desktop and approve it by keyboard in VS Code. Replay describes edits without writing them, so the test applies the recorded edit to the disposable repository after approval. Compare both sides of the native diff to the file contents at each Git checkpoint.
4. Disconnect VS Code, reopen the conversation on desktop and uninstall the extension.

### Local measurements for 0.0.6

Tested on macOS 27.2.1 (arm64) with VS Code 1.105.0 and 1.150.0, a local Loopy server from commit 72ce5868d6, Git, and a deterministic Replay provider. The 1.105.0 floor uses a Node 22 extension host with a built-in WebSocket. The provider made an actual edit in a disposable repository. These measurements are single-machine observations and include editor overhead.

| Check                                                                  | Observation                                                                                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| First Open Loopy command to pairing control, including command palette | 985 ms on 1.105.0 and 1,354 ms on 1.150.0                                                                                     |
| Streamed report on 1.150.0                                             | 800 sections, 73,460 visible characters, 4.99 s from send to final text including Replay delays, ended at the bottom          |
| Three hide and reopen cycles                                           | Final text appeared once in 280, 205 and 247 ms                                                                               |
| Hidden after the long report                                           | No sidebar iframe. Extension host RSS fell from 110.53 to 89.62 MiB in 36.1 s with 0.01 CPU seconds (about 0.03% of one core) |

Measure CPU time and resident memory for the profile's extension host PID from the Extension Host log. These figures include built-in extensions. Keep the workspace and other extensions fixed when comparing runs. Use a fresh profile for startup. Repeat on the target OS before claiming additional platform coverage.

The automated client check passed on Debian 12 with VS Code 1.105.0 and Electron 44.10.1 on arm64 and emulated x64. Upgrading from 0.0.5 to 0.0.6 in a separate profile preserved the pairing and selected conversation after reload. A reply sent from the upgraded extension appeared on desktop. Two windows sharing one disposable profile covered sign-out from another window, a cancelled pairing prompt, read-only permissions and a reload. A separate read-only window for a sibling worktree displayed only its own thread.

Independent macOS arm64 and Linux x64 builds passed all 80 extension tests and produced byte-identical VSIX files with the same source and commit timestamp. On macOS, the VS Code 1.105.0 CLI crashed once while listing extensions after uninstall. The uninstall log and profile confirmed removal. The same check passed on retry and the full install and removal check passed in four more clean profiles.

### Live provider check for 0.0.6

On macOS 27.2.1 with VS Code 1.150.0, a clean profile paired with Loopy desktop. With the example keybinding installed, ⌘L attached three selected lines to a draft. Sending the prompt to Codex with GPT-6-Luna produced an approval request in both clients. The file stayed unchanged until approval in the editor. The provider changed one line and fixed both failing tests. All five tests in the disposable repository then passed. The native diff matched the original Git blob and the edited file exactly, even after another local edit.

A desktop follow-up appeared once after reopening the sidebar. The unsent draft stayed in VS Code. A read-only session recovered automatically after a restart on the same port and via **Retry** on a different port. Disconnect removed the editor session and cleared the draft. Desktop retained the conversation after disconnect. The isolated profile listed no extensions after uninstall.

Windows, hosted GitHub Actions and other live providers still need separate verification.

## Verify and publish

The **VS Code extension** workflow runs on relevant pull requests. To build without publishing, run it manually with **verify**, the default. It checks types, tests the extension, builds the universal VSIX, checks the file list and metadata, and runs the minimum supported editor with Loopy desktop on Linux. The 1.107.1 CLI installs and removes the same artifact on Linux, macOS and Windows. Download the **loopy-vsix** artifact and verify the extracted checksum with the command below.

```sh
shasum -a 256 -c loopy.vsix.sha256
```

Public release requires a separate decision. Confirm ownership of the aaf1007 publisher and namespace, complete registry agreements, and configure protected GitHub environments with required reviewers and a main-only deployment rule.

| Manual destination | Environment        | Environment secret |
| ------------------ | ------------------ | ------------------ |
| marketplace        | vscode-marketplace | VSCE_PAT           |
| open-vsx           | vscode-open-vsx    | OVSX_PAT           |

Run the workflow from main for one destination and enter the exact version from the extension manifest. Review the commit and the artifact from that run before approving its deployment. The publish job checks the checksum and version, then uploads the verified VSIX without rebuilding. The other registry requires a separate run. The workflow uses the commit time for archive entries, so you can compare checksums across runs of the same commit. To correct a published build, ship a new version. For local rollback, reinstall the previous VSIX and reload the window.
