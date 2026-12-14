import { ChatEditors, currentScope } from "./chatActions";
// @effect-diagnostics nodeBuiltinImport:off - VS Code supplies a Node extension host.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import { createLoopyConnection, type LoopyConnection } from "./connection/connection";
import { isProcessAlive } from "./connection/localServer";
import { createReadOnlyThreadsController } from "./threads/controller";
import type { PersistedThreadSelection } from "./threads/selection";
import * as vscode from "vscode";
import { sidebarState, type SidebarMessage, isViewMessage, type HostMessage } from "./bridge";
import { resolveFileLink } from "./openFile";
import { describeWorkspace } from "./workspace";

let activeConnection: LoopyConnection | undefined;
export async function deactivate() {
  await activeConnection?.dispose();
  activeConnection = undefined;
}

export function activate(context: vscode.ExtensionContext) {
  if (!vscode.workspace.isTrusted) return;

  const directory = context.extensionMode === vscode.ExtensionMode.Development ? "fixture" : "ui";
  const output = vscode.window.createOutputChannel("Loopy");
  context.subscriptions.push(output);
  const connection = createLoopyConnection({
    homeDir: NodeOS.homedir(),
    readFile: (path) => NodeFSP.readFile(path, "utf8").catch(() => undefined),
    isProcessAlive,
    secrets: context.secrets,
    isWorkspaceTrusted: () => vscode.workspace.isTrusted,
    remoteName: () => vscode.env.remoteName,
    promptPairingCode: () =>
      vscode.window.showInputBox({
        title: "Connect to Loopy",
        prompt: "Enter the pairing code from Loopy → Settings → Sharing & access.",
        password: true,
        ignoreFocusOut: true,
      }),
    log: (message) => output.appendLine(message),
  });
  activeConnection = connection;
  // oxlint-disable-next-line t3code/no-global-process-runtime -- VS Code activates the host outside the connection runtime.
  const platform = NodeOS.platform();
  let started = false;
  const editors = new ChatEditors();
  const root = vscode.Uri.joinPath(context.extensionUri, "dist", directory);

  context.subscriptions.push(
    vscode.commands.registerCommand("loopy.open", () =>
      vscode.commands.executeCommand("loopy.sidebar.focus"),
    ),
    vscode.window.registerWebviewViewProvider("loopy.sidebar", {
      resolveWebviewView(view) {
        const { webview } = view;
        webview.options = { enableScripts: true, localResourceRoots: [root] };

        const post = (message: HostMessage | SidebarMessage) => {
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- VS Code targets this specific webview.
          void webview.postMessage(message);
        };
        const selectionKey = "loopy.selectedThread";
        const controller = createReadOnlyThreadsController({
          adapter: connection.threads,
          pathOptions: {
            platform: platform === "darwin" || platform === "win32" ? platform : "linux",
          },
          initialVisible: false,
          initialPersistedSelection:
            context.workspaceState.get<PersistedThreadSelection>(selectionKey) ?? null,
          onPersistedSelectionChange: (selection) => {
            void context.workspaceState.update(selectionKey, selection ?? undefined);
          },
        });
        let ready = false;
        let generation = 0;
        let last: ReturnType<typeof sidebarState> | undefined;
        let lastAccess: ReturnType<typeof connection.access> | undefined;
        let lastScope: string | null | undefined;
        const publishEditor = () => {
          if (!ready || !view.visible) return;
          lastScope = currentScope(controller.getState());
          post({ type: "editor", editor: lastScope ? editors.view(lastScope) : null });
        };
        const sendState = () => {
          if (!ready || !view.visible) return;
          const access = connection.access();
          if (lastScope !== currentScope(controller.getState()) || access.mode !== lastAccess?.mode)
            publishEditor();
          if (access !== lastAccess) {
            lastAccess = access;
            post({ type: "access", access });
          }
          const state = sidebarState(connection.view(), controller.getState());
          if (last && JSON.stringify(last) === JSON.stringify(state)) return;
          last = state;
          post({ type: "sidebar", state });
        };
        const sync = async () => {
          const current = ++generation;
          const folders = vscode.workspace.workspaceFolders;
          const workspace = describeWorkspace(
            vscode.workspace.isTrusted,
            vscode.env.remoteName,
            folders,
          );
          ready = false;
          controller.setViewVisible(false);
          controller.setWorkspaceFolders([]);
          if (!view.visible) return;
          post({ type: "workspace", workspace });
          if (directory === "fixture" || workspace.kind !== "local" || !folders) return;
          const paths = await Promise.all(
            folders.map(async ({ uri }) => ({
              path: uri.fsPath,
              realPath: await NodeFSP.realpath(uri.fsPath).catch(() => null),
            })),
          );
          if (current !== generation) return;
          controller.setWorkspaceFolders(paths);
          controller.setViewVisible(true);
          ready = true;
          last = undefined;
          lastAccess = undefined;
          lastScope = undefined;
          sendState();
          const snapshot = controller.getState().activeThread.timeline;
          if (snapshot) post({ type: "timeline", update: { kind: "reset", snapshot } });
          if (!started) {
            started = true;
            await connection.start();
          }
        };
        const unsubscribe = connection.subscribe(sendState);
        const listeners = vscode.Disposable.from(
          { dispose: unsubscribe },
          controller,
          controller.subscribe((event) => {
            if (!ready || !view.visible) return;
            if (
              event.type === "workspace-changed" ||
              event.state.activeThread.threadId !== last?.threadId ||
              event.state.activeThread.kind !== last?.threadKind ||
              (event.state.workspace.freshness === "live" &&
                event.state.activeThread.freshness === "live") !== last?.live ||
              event.state.activeThread.isStale !== last?.stale ||
              (event.state.activeThread.subscriptionError !== null ||
                event.state.workspace.subscriptionError !== null) !== last?.failed
            )
              sendState();
            if (event.type === "active-thread-changed" && event.timelineUpdate.kind !== "noop") {
              post({ type: "timeline", update: event.timelineUpdate });
            }
          }),
          webview.onDidReceiveMessage(async (message: unknown) => {
            if (!isViewMessage(message)) return;
            if (message.type === "ready") return sync();
            if (!ready || !view.visible || !vscode.workspace.isTrusted) return;
            switch (message.type) {
              case "chat": {
                const state = controller.getState();
                const environmentId = state.workspace.environmentId;
                if (!environmentId) return;
                const created = await editors.handle(
                  state,
                  connection.access(),
                  message,
                  (command) => connection.execute(environmentId, command),
                  publishEditor,
                );
                if (
                  created &&
                  ready &&
                  view.visible &&
                  currentScope(controller.getState()) === message.scope
                )
                  controller.openThread(created);
                return;
              }
              case "file": {
                const { workspace, activeThread } = controller.getState();
                if (!workspace.activeCheckout || !activeThread.threadId) return;
                const current = generation;
                const target = await resolveFileLink(message.href, workspace.activeCheckout).catch(
                  () => null,
                );
                if (
                  current !== generation ||
                  activeThread.threadId !== controller.getState().activeThread.threadId
                )
                  return;
                if (target) {
                  const position = new vscode.Position(
                    (target.line ?? 1) - 1,
                    (target.column ?? 1) - 1,
                  );
                  try {
                    await vscode.window.showTextDocument(
                      vscode.Uri.file(target.path),
                      target.line ? { selection: new vscode.Range(position, position) } : {},
                    );
                    return;
                  } catch {
                    // A file can disappear between resolving a link and opening its editor.
                  }
                }
                void vscode.window.showWarningMessage(
                  "Loopy could not open this file in the active workspace.",
                );
                return;
              }
              case "checkout":
                return controller.selectCheckout(message.id);
              case "open": {
                const row = controller
                  .getState()
                  .workspace.threads.find((t) => t.threadId === message.id);
                if (row) controller.openThread(row.threadId);
                return;
              }
              case "earlier":
                await controller.loadEarlierHistory();
                return;
              case "back":
                return controller.backToThreadList();
              case "disconnect": {
                if (!connection.view().actions.includes("disconnect")) return;
                const result = await connection.disconnect();
                if (result) {
                  editors.clear();
                  controller.backToThreadList();
                  publishEditor();
                }
                if (result?.revokeInstructions)
                  void vscode.window.showInformationMessage(result.revokeInstructions);
                return;
              }
              default:
                await connection.handleWebviewMessage(message);
            }
          }),
          vscode.workspace.onDidChangeWorkspaceFolders(sync),
          view.onDidChangeVisibility(sync),
        );
        view.onDidDispose(() => {
          generation++;
          ready = false;
          listeners.dispose();
        });
        webview.html = sidebarHtml(webview, root);
      },
    }),
  );
}

function sidebarHtml(webview: vscode.Webview, root: vscode.Uri) {
  const resource = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, name));
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="${resource("sidebar.css")}">
  <title>Loopy</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${resource("sidebar.js")}"></script>
</body>
</html>`;
}
