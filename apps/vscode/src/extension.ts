import { t, setLanguage } from "./strings";
import { captureEditor, resolveSnapshot, type EditorSnapshot } from "./editorContext";
import { ChatEditors, currentScope } from "./chatActions";
// @effect-diagnostics nodeBuiltinImport:off - VS Code supplies a Node extension host.
import * as NodeFSP from "node:fs/promises";
import * as Effect from "effect/Effect";
import { registerDiffView } from "./diffView";
import { checkpointDiff } from "./checkpointDiff";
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

  const language = setLanguage(vscode.env.language);
  const directory = context.extensionMode === vscode.ExtensionMode.Development ? "fixture" : "ui";
  const output = vscode.window.createOutputChannel("Loopy");
  const editors = new ChatEditors();
  let waiting: { snapshot: EditorSnapshot; scope?: string; token?: symbol } | undefined;
  const clearDrafts = () => {
    waiting = undefined;
    editors.clear();
  };
  context.subscriptions.push(output);
  const connection = createLoopyConnection({
    homeDir: NodeOS.homedir(),
    readFile: (path) => NodeFSP.readFile(path, "utf8").catch(() => undefined),
    isProcessAlive,
    secrets: context.secrets,
    onExternalSignOut: clearDrafts,
    isWorkspaceTrusted: () => vscode.workspace.isTrusted,
    remoteName: () => vscode.env.remoteName,
    promptPairingCode: () =>
      vscode.window.showInputBox({
        title: t("Connect to Loopy"),
        prompt: t("Enter the pairing code from Loopy → Settings → Sharing & access."),
        password: true,
        ignoreFocusOut: true,
      }),
    log: (message) => output.appendLine(message),
  });
  activeConnection = connection;
  // oxlint-disable-next-line t3code/no-global-process-runtime -- VS Code activates the host outside the connection runtime.
  const platform = NodeOS.platform();
  let started = false;
  const showDiff = registerDiffView(context);
  const root = vscode.Uri.joinPath(context.extensionUri, "dist", directory);

  let attachToView: (() => void) | undefined;
  const warn = (text: string) => void vscode.window.showWarningMessage(text);
  const attachEditor = async (selection: boolean) => {
    if (!vscode.workspace.isTrusted || vscode.env.remoteName) return;
    const snapshot = captureEditor(vscode.window.activeTextEditor, selection);
    if (typeof snapshot === "string") return warn(snapshot);
    if (waiting) return warn(t("Loopy is still opening the previous attachment."));
    const request = { snapshot };
    waiting = request;
    try {
      await vscode.commands.executeCommand("loopy.sidebar.focus");
    } catch {
      if (waiting === request) waiting = undefined;
      return warn(t("Open Loopy and choose a checkout, then try again."));
    }
    if (waiting !== request) return;
    attachToView?.();
    if (waiting === request) {
      Effect.runFork(
        Effect.delay(
          Effect.sync(() => {
            if (waiting !== request) return;
            waiting = undefined;
            warn(t("Connect Loopy and choose a checkout, then try again."));
          }),
          "10 seconds",
        ),
      );
    }
  };
  context.subscriptions.push(
    vscode.commands.registerCommand("loopy.sendSelection", () => attachEditor(true)),
    vscode.commands.registerCommand("loopy.attachFile", () => attachEditor(false)),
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

        let last: ReturnType<typeof sidebarState> | undefined;
        let lastAccess: ReturnType<typeof connection.access> | undefined;
        let lastScope: string | null | undefined;
        const publishEditor = ({ focusMessage = false } = {}) => {
          if (!ready || !view.visible) return;
          lastScope = currentScope(controller.getState());
          post({
            type: "editor",
            editor: lastScope ? { ...editors.view(lastScope), focusMessage } : null,
          });
        };
        let syncToken = Symbol();
        const tryAttach = () => {
          const request = waiting;
          if (!ready || !view.visible || !request || request.token === syncToken) return;
          const state = controller.getState();
          const checkout = state.workspace.activeCheckout;
          const scope = currentScope(state);
          const access = connection.access().mode;
          if (
            access === "checking" ||
            state.workspace.kind === "loading" ||
            state.activeThread.kind === "loading"
          )
            return;
          const reject = (reason: string) => {
            if (waiting !== request) return;
            waiting = undefined;
            warn(reason);
          };
          if (access !== "write")
            return reject(
              t("Pair Loopy with View environment and Operate tasks to attach editor text."),
            );
          if (state.workspace.freshness !== "live" || state.activeThread.freshness !== "live")
            return;
          if (!checkout || !scope) return reject(t("Choose the matching checkout in Loopy first."));
          if (
            state.activeThread.timeline?.controls.archived ||
            state.activeThread.timeline?.pendingRequests.length
          )
            return reject(t("Open a writable conversation without pending requests first."));
          const changed = t("The Loopy conversation changed. Attach the file again.");
          if (request.scope && request.scope !== scope) return reject(changed);
          request.scope = scope;
          const token = syncToken;
          request.token = token;
          void resolveSnapshot(request.snapshot, checkout)
            .catch(() => null)
            .then((file) => {
              if (waiting !== request || token !== syncToken) return;
              // A fresh shell subscription can clear a cached checkout during path validation.
              const latest = controller.getState();
              if (
                latest.workspace.kind === "loading" ||
                latest.activeThread.kind === "loading" ||
                latest.workspace.freshness !== "live" ||
                latest.activeThread.freshness !== "live"
              ) {
                delete request.token;
                return;
              }
              if (!file)
                return reject(
                  t("Only files in the selected checkout and open workspace can be attached."),
                );
              if (
                !ready ||
                !view.visible ||
                currentScope(latest) !== scope ||
                connection.access().mode !== "write"
              )
                return reject(changed);
              waiting = undefined;
              const error = editors.attach(scope, file);
              if (error) return warn(error);
              publishEditor({ focusMessage: true });
            });
        };
        attachToView = tryAttach;
        const sendState = () => {
          if (!ready || !view.visible) return;
          if (waiting) tryAttach();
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
          syncToken = Symbol();
          const current = syncToken;
          const folders = vscode.workspace.workspaceFolders;
          const workspace = describeWorkspace(
            vscode.workspace.isTrusted,
            vscode.env.remoteName,
            folders,
          );
          ready = false;
          controller.setViewVisible(false);
          if (!view.visible) return;
          post({ type: "workspace", workspace });
          if (directory === "fixture" || workspace.kind !== "local" || !folders) {
            controller.setWorkspaceFolders([]);
            return;
          }
          const paths = await Promise.all(
            folders.map(async ({ uri }) => ({
              path: uri.fsPath,
              realPath: await NodeFSP.realpath(uri.fsPath).catch(() => null),
            })),
          );
          if (current !== syncToken) return;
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
              if (editors.discardResolvedAnswers(event.state)) publishEditor();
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
              case "diff": {
                const state = controller.getState();
                const checkout = state.workspace.activeCheckout;
                const item = state.activeThread.timeline?.items.find(
                  (row) => row.id === message.itemId,
                );
                if (
                  !checkout ||
                  state.activeThread.kind !== "ready" ||
                  item?.kind !== "tool-summary" ||
                  item.itemType !== "checkpoint" ||
                  !item.checkpoint ||
                  !item.checkpoint.files.some((file) => file.path === message.path)
                )
                  return;
                const current = syncToken;
                const result = await checkpointDiff(checkout, item.checkpoint, message.path);
                if (
                  !ready ||
                  current !== syncToken ||
                  currentScope(controller.getState()) !== currentScope(state)
                )
                  return;
                if (typeof result === "string") return warn(result);
                await showDiff(result, item.checkpoint.ordinal);
                return;
              }
              case "attach-file":
                if (
                  currentScope(controller.getState()) === message.scope &&
                  connection.access().mode === "write"
                )
                  await attachEditor(false);
                return;
              case "file": {
                const { workspace, activeThread } = controller.getState();
                if (!workspace.activeCheckout || !activeThread.threadId) return;
                const current = syncToken;
                const target = await resolveFileLink(message.href, workspace.activeCheckout).catch(
                  () => null,
                );
                if (
                  current !== syncToken ||
                  workspace.activeCheckout.checkoutKey !==
                    controller.getState().workspace.activeCheckout?.checkoutKey ||
                  activeThread.threadId !== controller.getState().activeThread.threadId
                )
                  return;
                if (target) {
                  try {
                    const document = await vscode.workspace.openTextDocument(
                      vscode.Uri.file(target.path),
                    );
                    if (
                      current !== syncToken ||
                      activeThread.threadId !== controller.getState().activeThread.threadId
                    )
                      return;
                    const position = document.validatePosition(
                      new vscode.Position((target.line ?? 1) - 1, (target.column ?? 1) - 1),
                    );
                    const end = target.endLine
                      ? document.lineAt(Math.min(document.lineCount, target.endLine) - 1).range.end
                      : position;
                    await vscode.window.showTextDocument(document, {
                      viewColumn: vscode.ViewColumn.Active,
                      ...(target.line ? { selection: new vscode.Range(position, end) } : {}),
                    });
                    return;
                  } catch {
                    // A file can disappear between resolving a link and opening its editor.
                  }
                }
                void vscode.window.showWarningMessage(
                  t("Loopy could not open this file in the active workspace."),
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
                  clearDrafts();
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
          view.onDidChangeVisibility(() => {
            // On reveal, wait for the recreated webview's ready message before consuming a selection.
            if (!view.visible) void sync();
          }),
        );
        view.onDidDispose(() => {
          ready = false;
          syncToken = Symbol();
          if (attachToView === tryAttach) attachToView = undefined;
          listeners.dispose();
        });
        webview.html = sidebarHtml(webview, root, language);
      },
    }),
  );
}

function sidebarHtml(webview: vscode.Webview, root: vscode.Uri, language: "es" | "en") {
  const resource = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, name));
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  return `<!doctype html>
<html lang="${language}">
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
