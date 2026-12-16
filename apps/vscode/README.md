# Loopy for VS Code

Start and follow conversations on the local Loopy server in a trusted VS Code desktop workspace.

## Install and connect

Use VS Code desktop 1.105.0 or later and a running local Loopy server with pairing support. Install Git for checkpoint comparisons. The extension runs in trusted local folders. Remote SSH, WSL, Dev Containers, Codespaces, virtual workspaces, browser windows and Restricted Mode are unsupported.

To install or upgrade a release candidate, run **Extensions: Install from VSIX…** and select the downloaded file. Save any unsent drafts outside the sidebar before reloading the window. The extension uses your VS Code display language for English and Spanish, with English as the fallback. Conversation text and provider-supplied options keep their original language.

1. Start Loopy desktop on this computer with its default data directory.
2. Open the project folder or a Loopy worktree in VS Code. Select the Ribbon L in the Activity Bar or run **Open Loopy**.
3. In Loopy, open **Settings → Sharing & access** and create a pairing code with **View environment**. Add **Operate tasks** to send messages and respond to requests. This allows agents to act on your machine. Select **Enter pairing code** in VS Code and paste the code into the masked prompt. A pairing link must point to the same loopback address as the local server.
4. Choose the checkout if prompted, then select a conversation. Open the same thread in Loopy to follow updates in both places.

VS Code windows that share the same secure storage use one Loopy session. Pairing in one window updates access in the others. Disconnecting signs those windows out and clears unsent drafts. Save anything you want to keep before disconnecting.

## Chat

Choose **New thread**, choose a model grouped by provider, then type your message. Enter sends it and Shift+Enter adds a line. New threads require approval. Replies keep the existing thread’s access and interaction modes. Use **Stop** to interrupt an active turn. Approvals and questions update in both clients, so you can respond in either one.

If you see **Enable chat**, disconnect and pair again with both permissions. An existing read-only session stays read-only.

Unsent prompts and unfinished answers stay in memory for each checkout and thread until you disconnect or reload the window. If you answer a question on another device, the sidebar shows that answer and discards the unfinished one. Reconnecting never sends a prompt automatically. If a send is unconfirmed, check the conversation before retrying.

## Editor context and review

Select text in a local file, right-click and choose **Send to Loopy**. You can assign a shortcut to **Send to Loopy** in VS Code’s **Keyboard Shortcuts** editor. To attach the whole file, use the paperclip in the composer or run **Loopy: Attach Active File**. The draft shows the file and selection lines. Remove an attachment with **×**. Nothing is sent until you send the message.

Loopy captures the text at the time you attach it, including unsaved changes. It does not save the file. Reattach it to include later edits. The captured text becomes part of the conversation when you send. Save untitled documents first. For large files, select a smaller section.

Select **Review changes** under a reply. A single file opens directly in VS Code’s read-only diff editor. For several files, choose a file from the list. Each row shows lines added and removed for that turn. Loopy needs Git and both local checkpoints. The diff uses the recorded versions, even if you have edited the file since. Loopy flags incomplete file lists and skips missing, binary or non-UTF-8 snapshots and files over 2 MiB.

Expand a command summary to inspect the commands, exit status and available output previews. Code blocks include a copy button. Select a file reference to open it in the editor at the indicated line. Files must be inside the selected checkout and an open workspace folder. Remote images are not fetched.

## Keyboard navigation

Use Tab and Shift+Tab to move between controls. Press Enter or Space on a button, and use the arrow keys in the model picker. Focus the conversation to scroll with Page Up and Page Down. **Back to threads** returns focus to the selected conversation.

Loopy leaves existing editor shortcuts alone. In **Keyboard Shortcuts**, use **Show Same Keybindings** to check for conflicts. For example, add the following entry to your keybindings to use ⌘L on macOS only while code is selected. Use a different key if you want to keep an overlapping binding.

```json
{
  "key": "cmd+l",
  "command": "loopy.sendSelection",
  "when": "editorTextFocus && editorHasSelection && isWorkspaceTrusted && resourceScheme == file && !remoteName"
}
```

## Disconnect and troubleshoot

- **Cannot connect** — Start Loopy with its default data directory on the same computer. After restarting Loopy or changing ports, choose **Retry**. If the versions are incompatible, update the client or server indicated in the sidebar.
- **Pairing rejected** — Create a fresh code in **Sharing & access**. If VS Code cannot access secure storage, unlock the system keychain or credential store and retry. You do not need to reset your keychain to install Loopy. Remove unused VS Code sessions in Loopy before pairing again.
- **Missing conversations** — Confirm the exact folder or worktree is open in both apps. In multi-root workspaces, choose the matching checkout. If the sidebar is hidden, reopen it to refresh the timeline.
- **Uninstall** — Choose **Disconnect** in the sidebar first. This clears the session from VS Code SecretStorage and requests revocation of this client. If the server was offline, could not confirm sign-out or you already uninstalled the extension, remove the VS Code session in **Sharing & access**. Uninstall Loopy from the Extensions view. Your projects and conversations remain in Loopy.
