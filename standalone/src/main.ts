import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  safeStorage,
  session,
  shell,
} from "electron";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { account, startLogin } from "./accounts.ts";
import { Engine } from "./engine.ts";
import { reply } from "./subscription.ts";
import { models } from "./assistant.ts";
import { Ollama } from "./ollama.ts";
import { Browse, Command, type Result } from "./domain.ts";
import { Library, writePrivate } from "./library.ts";
import { Messenger } from "./messenger.ts";
import { Problem, reason } from "./problem.ts";
import { Grant, mcpAddress } from "./t3/auth.ts";
import type { Vault } from "./connection.ts";

function secureVault(file: string): Vault {
  return {
    async read() {
      if (!NodeFS.existsSync(file)) return;
      const { result } = await safeStorage.decryptStringAsync(NodeFS.readFileSync(file));
      return Grant.parse(JSON.parse(result));
    },
    async save(grant) {
      if (
        !(await safeStorage.isAsyncEncryptionAvailable()) ||
        safeStorage.getSelectedStorageBackend?.() === "basic_text"
      ) {
        throw new Problem("Unlock the system keychain before connecting T3.");
      }
      writePrivate(file, await safeStorage.encryptStringAsync(JSON.stringify(grant)));
    },
    forget: () => NodeFS.rmSync(file, { force: true }),
  };
}

async function localT3() {
  const path = NodePath.join(NodeOS.homedir(), ".t3", "bin", "t3");
  try {
    const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(
      path,
      ["mcp", "url", "--json"],
      { timeout: 8000, maxBuffer: 16000, windowsHide: true },
    );
    return mcpAddress(JSON.parse(stdout).url).href;
  } catch {
    throw new Problem("Open T3 Code, then copy its MCP URL from Settings → Sharing & access.");
  }
}

async function result<T>(operation: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await operation() };
  } catch (error) {
    return { ok: false, message: reason(error) };
  }
}

const hidden = app.commandLine.hasSwitch("loopy-hidden");
const page = NodePath.join(__dirname, "..", "index.html");
let exiting = false;
let messenger: Messenger | undefined;
let mainWindow: BrowserWindow | undefined;
function activate() {
  if (!mainWindow || hidden) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function start() {
  if (hidden) await app.dock?.hide();
  const folder = app.getPath("userData");
  const ollama = new Ollama(folder);
  app.once("before-quit", () => ollama.close());
  const library = new Library(
    NodePath.join(folder, "chats-v3.json"),
    NodePath.join(folder, "chats-v2.json"),
    NodePath.join(folder, "chats.json"),
  );
  const win = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 390,
    minHeight: 510,
    show: false,
    backgroundColor: library.data.theme === "light" ? "#fafafa" : "#121212",
    title: "Loopy Bots",
    ...(app.dock ? { titleBarStyle: "hidden", trafficLightPosition: { x: 19, y: 21 } } : {}),
    webPreferences: {
      preload: NodePath.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  mainWindow = win;
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());
  const service = new Messenger(library, {
    ollama,
    subscription: reply,
    open: (url) => shell.openExternal(url),
    vault: secureVault(NodePath.join(folder, "t3.bin")),
    update: (snapshot) => {
      if (!win.isDestroyed()) win.webContents.send("loopy:update", snapshot);
    },
    notify(state, link) {
      if (!Notification.isSupported()) return;
      const notice = new Notification({
        title: library.bot(link.botId).name,
        body: link.title + " · " + state,
      });
      notice.on("click", () => {
        activate();
        const source = library.data.links.find((item) => item.id === link.id);
        if (source)
          void service
            .run({ type: "openChat", botId: source.botId, chatId: source.chatId })
            .catch(() => {});
      });
      notice.show();
    },
  });
  messenger = service;
  const handle = (channel: string, operation: (input: unknown) => unknown) => {
    ipcMain.handle(channel, (event, input: unknown) => {
      if (
        event.sender !== win.webContents ||
        !event.senderFrame ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== NodeURL.pathToFileURL(page).href
      ) {
        throw new Error("Invalid sender");
      }
      return operation(input);
    });
  };
  handle("loopy:snapshot", () => service.snapshot());
  handle("loopy:command", (input) => result(() => service.run(Command.parse(input))));
  handle("loopy:browse", (input) => result(() => service.browse(Browse.parse(input))));
  handle("loopy:save-document", (id) =>
    result(async () => {
      if (typeof id !== "string") throw new Problem("Choose a file in chat.");
      const file = library.document(id);
      const ext = NodePath.extname(file.name).toLowerCase();
      const save = await dialog.showSaveDialog(win, {
        title: "Save a copy",
        defaultPath: NodePath.join(app.getPath("downloads"), file.name),
        filters: [{ name: ext === ".md" ? "Markdown" : "Text", extensions: [ext.slice(1)] }],
      });
      if (save.canceled || !save.filePath) return false;
      if (NodePath.extname(save.filePath).toLowerCase() !== ext)
        throw new Problem("Keep the " + ext + " extension when saving.");
      try {
        writePrivate(save.filePath, file.text);
        return true;
      } catch {
        throw new Problem("Couldn’t save the file. Choose a writable location and try again.");
      }
    }),
  );
  let login: AbortController | undefined;
  function stopLogin() {
    login?.abort();
  }
  app.once("before-quit", stopLogin);
  win.webContents.on("render-process-gone", stopLogin);
  handle("loopy:stop-login", stopLogin);
  handle("loopy:login", (input) =>
    result(async () => {
      const engine = Engine.parse(input);
      if (login) throw new Problem("Finish the current sign-in first.");
      login = new AbortController();
      try {
        await startLogin(engine, login.signal);
      } finally {
        login = undefined;
      }
    }),
  );
  handle("loopy:setup-guide", (input) =>
    result(() =>
      shell.openExternal(
        Engine.parse(input) === "codex"
          ? "https://developers.openai.com/codex/cli/"
          : "https://code.claude.com/docs/en/setup",
      ),
    ),
  );
  handle("loopy:account", (input) => result(() => account(Engine.parse(input))));
  handle("loopy:models", () => result(async () => models(await ollama.connect())));
  handle("loopy:local-t3", () => result(localT3));
  win.on("hide", () => service.visible(false));
  win.on("minimize", () => service.visible(false));
  win.on("show", () => service.visible(true));
  win.on("restore", () => service.visible(true));
  win.on("close", (event) => {
    if (app.dock && !exiting) {
      event.preventDefault();
      win.hide();
    }
  });
  await service.restore();
  await win.loadFile(page);
  if (!hidden) win.show();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", activate);
  app.on("activate", activate);
  app.on("before-quit", () => {
    exiting = true;
    messenger?.close();
  });
  app.on("window-all-closed", () => app.quit());
  void app
    .whenReady()
    .then(start)
    .catch(() => {
      const message =
        "Loopy couldn’t open your local profile. Check available space and the files in " +
        app.getPath("userData") +
        ".";
      if (!hidden) dialog.showErrorBox("Loopy Bots couldn’t start", message);
      else console.error(message);
      app.quit();
    });
}
