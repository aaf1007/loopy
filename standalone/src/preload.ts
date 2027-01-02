import { contextBridge, ipcRenderer } from "electron";
import type { Desktop, Update } from "./domain.ts";

const bridge: Desktop = {
  snapshot: () => ipcRenderer.invoke("loopy:snapshot"),
  listen(listener) {
    const handler = (_event: Electron.IpcRendererEvent, update: Update) => listener(update);
    ipcRenderer.on("loopy:update", handler);
    return () => ipcRenderer.removeListener("loopy:update", handler);
  },
  run: (command) => ipcRenderer.invoke("loopy:command", command),
  browse: (input) => ipcRenderer.invoke("loopy:browse", input),
  saveDocument: (id) => ipcRenderer.invoke("loopy:save-document", id),
  setupGuide: (engine) => ipcRenderer.invoke("loopy:setup-guide", engine),
  startLogin: (engine) => ipcRenderer.invoke("loopy:login", engine),
  stopLogin: () => ipcRenderer.invoke("loopy:stop-login"),
  account: (engine) => ipcRenderer.invoke("loopy:account", engine),
  models: () => ipcRenderer.invoke("loopy:models"),
  localT3: () => ipcRenderer.invoke("loopy:local-t3"),
};
contextBridge.exposeInMainWorld("loopy", bridge);
