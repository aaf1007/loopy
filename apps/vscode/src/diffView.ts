import { t } from "./strings";
import * as vscode from "vscode";
import type { checkpointDiff } from "./checkpointDiff";

export function registerDiffView(context: vscode.ExtensionContext) {
  const scheme = "loopy-snapshot";
  const documents = new Map<string, string>();
  let serial = 0;
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent(uri) {
        return documents.get(uri.toString());
      },
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      if (doc.uri.scheme === scheme) documents.delete(doc.uri.toString());
    }),
  );
  return async (
    diff: Exclude<Awaited<ReturnType<typeof checkpointDiff>>, string>,
    turn: number,
  ) => {
    const id = ++serial;
    const left = vscode.Uri.from({ scheme, path: "/" + id + "/before/" + diff.oldPath });
    const right = vscode.Uri.from({ scheme, path: "/" + id + "/after/" + diff.newPath });
    documents.set(left.toString(), diff.left);
    documents.set(right.toString(), diff.right);
    const change = diff.added ? t("Added") : diff.deleted ? t("Deleted") : t("Changes");
    try {
      await vscode.commands.executeCommand(
        "vscode.diff",
        left,
        right,
        change + " · " + diff.newPath + " · " + t("Turn {0}", turn),
        { preview: true },
      );
    } catch {
      documents.delete(left.toString());
      documents.delete(right.toString());
      void vscode.window.showWarningMessage(t("Loopy could not open the comparison."));
    }
  };
}
