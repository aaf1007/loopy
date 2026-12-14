# Loopy for VS Code

Start and follow conversations on the local Loopy server in a trusted VS Code desktop workspace.

1. Start Loopy desktop on this computer with its default data directory.
2. Open the project folder or a Loopy worktree in VS Code. Select the Ribbon L in the Activity Bar or run **Open Loopy**.
3. In Loopy, open **Settings → Sharing & access** and create a pairing code with **View environment**. Add **Operate tasks** to send messages and respond to requests. This allows agents to act on your machine. Select **Enter pairing code** in VS Code and paste the code into the masked prompt. A pairing link must point to the same loopback address as the local server.
4. Choose the checkout if prompted, then select a conversation. Open the same thread in Loopy to follow updates in both places.

## Chat

Choose **New thread**, select a provider and model, then type your message. Enter sends it and Shift+Enter adds a line. New threads require approval. Replies keep the existing thread’s access and interaction modes. Use **Stop** to interrupt an active turn. Approvals and questions update in both clients, so you can respond in either one.

If you see **Enable chat**, disconnect and pair again with both permissions. An existing read-only session stays read-only.

Unsent prompts stay in memory for each checkout and thread until you disconnect or reload the window. Reconnecting never sends a prompt automatically. If a send is unconfirmed, check the conversation before retrying.

Expand a command summary to inspect the commands, exit status and available output previews. Code blocks include a copy button. Select a file reference to open it in the editor at the indicated line. Files must be inside the selected checkout and an open workspace folder. Remote images are not fetched.

The extension stores its session in VS Code SecretStorage. Select **Disconnect** to clear local access and request revocation. If the server is offline or too old to confirm sign-out, remove the VS Code session in **Sharing & access**. Remote windows, virtual folders and Restricted Mode are unsupported.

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
vp run package
profile=$(mktemp -d)
code --user-data-dir "$profile/data" --extensions-dir "$profile/extensions" --install-extension "$PWD/dist/loopy.vsix"
code --new-window --user-data-dir "$profile/data" --extensions-dir "$profile/extensions" "$PWD"
```
