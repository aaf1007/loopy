import { t } from "../strings";
import { FolderClosed } from "lucide-react";
import { createRoot } from "react-dom/client";
import type { ComponentType } from "react";
import { isHostMessage, type ViewMessage, type Workspace, type SidebarMessage } from "../bridge";
import "./sidebar.css";

declare function acquireVsCodeApi(): { postMessage(message: ViewMessage): void };

const guidance = {
  empty: t("Use File → Open Folder to open a local project in VS Code."),
  remote: t("Loopy supports local windows only. Open the folder in a local VS Code window."),
  virtual: t(
    "Loopy needs files on this computer. Open a local checkout instead of a virtual workspace.",
  ),
  restricted: t(
    "Loopy is disabled in Restricted Mode. Only trust a folder if you know its contents.",
  ),
};

function Sidebar({ workspace, Content }: { workspace: Workspace; Content: ComponentType }) {
  return (
    <>
      <header>
        <div className="brand">
          <span className="ribbon" />
          Loopy
        </div>
        {workspace.kind === "local" && (
          <div className="workspace">
            <FolderClosed size={15} aria-hidden />
            <bdi>{workspace.name}</bdi>
          </div>
        )}
      </header>
      <main>
        {workspace.kind === "local" ? (
          <Content />
        ) : (
          <section>
            <h1>
              {workspace.kind === "restricted" ? t("Restricted Mode") : t("Open a local folder")}
            </h1>
            <p>{guidance[workspace.kind]}</p>
          </section>
        )}
      </main>
    </>
  );
}

export function mount(Content: ComponentType, receive?: (message: SidebarMessage) => void) {
  const host = acquireVsCodeApi();
  const root = createRoot(document.getElementById("root")!);
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (isHostMessage(event.data)) {
      root.render(<Sidebar workspace={event.data.workspace} Content={Content} />);
    } else if (
      event.data &&
      typeof event.data === "object" &&
      "type" in event.data &&
      (event.data.type === "sidebar" ||
        event.data.type === "editor" ||
        event.data.type === "access" ||
        event.data.type === "timeline")
    ) {
      receive?.(event.data as SidebarMessage);
    }
  });
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- VS Code routes this to the owning extension.
  host.postMessage({ type: "ready" });
  return (message: ViewMessage) => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- VS Code targets this webview’s extension.
    host.postMessage(message);
  };
}
