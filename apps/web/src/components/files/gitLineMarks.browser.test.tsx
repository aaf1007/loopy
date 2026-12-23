import {
  EnvironmentId,
  type ProjectReadFileResult,
  type ReviewDiffPreviewInput,
  type ReviewDiffPreviewResult,
  ThreadId,
  type VcsStatusResult,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import appCss from "~/index.css?inline";
import { getSyntaxHighlighterPromise } from "~/lib/syntaxHighlighting";
import { isMacPlatform } from "~/lib/utils";

interface WorkspaceFile {
  contents: string;
  /** What Git answers for the file; "offline" fails and "pending" never answers. */
  git: Partial<ReviewDiffPreviewResult["sources"][number]> | "none" | "offline" | "pending";
}
type GitStatus = AsyncResult.AsyncResult<VcsStatusResult, string>;
const workspace = vi.hoisted(() => ({
  files: {} as Record<string, WorkspaceFile>,
  onSave: undefined as ((file: WorkspaceFile) => void) | undefined,
  savesLand: true,
  diffReads: [] as ReviewDiffPreviewInput[],
  /** Repositories the thread changed, inside the workspace. */
  repositories: [] as string[],
}));

vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  runAtomCommand: (async (
    _registry: unknown,
    _command: unknown,
    request: { input: { relativePath: string; contents: string } },
  ) => {
    if (!workspace.savesLand) return new Promise(() => {});
    const file = workspace.files[request.input.relativePath]!;
    file.contents = request.input.contents;
    workspace.onSave?.(file);
    return AsyncResult.success(undefined);
  }) as never,
}));
vi.mock(import("~/state/projects"), async (original) => {
  const actual = await original();
  const read = Atom.family((key: string) =>
    Atom.make(
      Effect.sync((): ProjectReadFileResult => {
        const { relativePath } = (JSON.parse(key) as { input: { relativePath: string } }).input;
        const { contents } = workspace.files[relativePath]!;
        return { relativePath, contents, byteLength: contents.length, truncated: false };
      }),
    ).pipe(Atom.keepAlive),
  );
  return {
    ...actual,
    projectEnvironment: {
      ...actual.projectEnvironment,
      readFile: ((target: unknown) => read(JSON.stringify(target))) as never,
    },
  };
});
vi.mock(import("~/state/review"), async (original) => {
  const actual = await original();
  const read = Atom.family((key: string) => {
    const { input } = JSON.parse(key) as { input: ReviewDiffPreviewInput };
    return Atom.make(
      Effect.suspend(() => {
        workspace.diffReads.push(input);
        const relativePath = input.file!.path.slice("/workspace/".length);
        const { git } = workspace.files[relativePath]!;
        if (git === "pending") return Effect.never;
        if (git === "offline") return Effect.fail("offline");
        return Effect.succeed({
          cwd: input.cwd,
          generatedAt: DateTime.makeUnsafe(0),
          sources:
            git === "none"
              ? []
              : [
                  {
                    id: "working-tree",
                    kind: "working-tree",
                    title: "Working tree",
                    baseRef: "HEAD",
                    headRef: null,
                    diff: "",
                    diffHash: "hash",
                    truncated: false,
                    ...git,
                  },
                ],
        } satisfies ReviewDiffPreviewResult);
      }),
    ).pipe(Atom.keepAlive);
  });
  return {
    ...actual,
    reviewEnvironment: {
      ...actual.reviewEnvironment,
      diffPreview: ((target: unknown) => read(JSON.stringify(target))) as never,
    },
  };
});
vi.mock(import("~/state/vcs"), async (original) => {
  const actual = await original();
  const status = Atom.family((_key: string) =>
    Atom.make<GitStatus>(AsyncResult.initial(true)).pipe(Atom.keepAlive),
  );
  return {
    ...actual,
    vcsEnvironment: {
      ...actual.vcsEnvironment,
      status: ((target: unknown) => status(JSON.stringify(target))) as never,
    },
  };
});
vi.mock(import("~/state/threads"), async (original) => {
  const actual = await original();
  const thread = Atom.make(() => ({
    projection: {
      checkpointScopes: workspace.repositories.map((cwd) => ({
        id: cwd,
        parentScopeId: null,
        cwd,
        repositoryPath: cwd,
      })),
    },
  }));
  return {
    ...actual,
    environmentThreadDetails: {
      ...actual.environmentThreadDetails,
      quietThreadAtom: (() => thread) as never,
    },
  };
});
vi.mock(import("~/state/session"), async (original) => {
  const actual = await original();
  const signedOut = Atom.make(AsyncResult.initial<never>());
  return {
    ...actual,
    environmentSession: { ...actual.environmentSession, sessionStateAtom: () => signedOut },
    readEnvironmentScope: () => true,
    useEnvironmentScope: () => true,
  };
});
vi.mock(import("~/state/filesystem"), async (original) => ({
  ...(await original()),
  useFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const noConfig = Atom.make(null);
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => noConfig) as never },
  };
});
vi.mock(import("~/remoteOpen"), async (original) => ({
  ...(await original()),
  useRemoteOpenState: () => ({ mode: "local-exec" }) as never,
  useRemoteOpenResolution: () => ({ state: { mode: "local-exec" }, isResolved: true }) as never,
}));
vi.mock(import("~/browser/previewRuntime"), async (original) => ({
  ...(await original()),
  usePreviewAvailable: () => false,
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentHttpBaseUrl: () => "http://environment.test",
}));
vi.mock(import("./FileBreadcrumbs"), () => ({ FileBreadcrumbs: () => <></> }));
vi.mock(import("./FileBrowserPanel"), () => ({ default: () => <></> }));
vi.mock(import("../DiffWorkerPoolProvider"), () => ({
  DiffWorkerPoolProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { vcsEnvironment } from "~/state/vcs";
import FilePreviewPanel from "./FilePreviewPanel";

const lines = (...values: string[]) => `${values.join("\n")}\n`;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => `line${from + index}`);

// HEAD holds line1 to line20.
const CHANGED = lines(
  "line1",
  ...range(3, 5),
  "changed",
  ...range(7, 17),
  "inserted",
  ...range(18, 20),
);
const CHANGED_PATCH = `diff --git a/notes.txt b/notes.txt
--- a/notes.txt
+++ b/notes.txt
@@ -1,9 +1,8 @@
 line1
-line2
 line3
 line4
 line5
-line6
+changed
 line7
 line8
 line9
@@ -15,6 +14,7 @@
 line15
 line16
 line17
+inserted
 line18
 line19
 line20
`;
const CHANGED_MARKS = { 1: "removed", 5: "modified", 17: "added" };

let environment = 0;
function panel(relativePath = "notes.txt", workspaceMutationId: string | null = null) {
  const environmentId = EnvironmentId.make(`git-line-marks-${environment}`);
  const threadRef = { environmentId, threadId: ThreadId.make("thread") };
  return (
    <AppAtomRegistryProvider>
      <div style={{ display: "flex", height: 700, width: 900 }}>
        <FilePreviewPanel
          environmentId={environmentId}
          cwd="/workspace"
          projectName="Project"
          relativePath={relativePath}
          threadRef={threadRef}
          composerDraftTarget={threadRef}
          keybindings={[]}
          availableEditors={[]}
          openInShortcutEnabled={false}
          revealLine={null}
          revealRequestId={0}
          onOpenFile={vi.fn()}
          onNavigateFolder={vi.fn()}
          folderTrail={undefined}
          onPendingChange={vi.fn()}
          selectedFilePending={false}
          workspaceMutationId={workspaceMutationId}
        />
      </div>
    </AppAtomRegistryProvider>
  );
}

function publishGitStatus(
  status: Partial<VcsStatusResult> | "failed",
  input: { cwd: string; includeRemote?: boolean } = { cwd: "/workspace" },
) {
  const environmentId = EnvironmentId.make(`git-line-marks-${environment}`);
  appAtomRegistry.set(
    vcsEnvironment.status({ environmentId, input }) as unknown as Atom.Writable<GitStatus>,
    status === "failed"
      ? AsyncResult.failure(Cause.fail("offline"))
      : AsyncResult.success({
          isRepo: true,
          hasPrimaryRemote: false,
          isDefaultRef: true,
          refName: "main",
          hasWorkingTreeChanges: true,
          workingTree: { files: [], insertions: 0, deletions: 0 },
          hasUpstream: false,
          aheadCount: 0,
          behindCount: 0,
          pr: null,
          ...status,
        }),
  );
}

const editorRoot = () => document.querySelector("diffs-container")?.shadowRoot;
function marks() {
  const cells = editorRoot()?.querySelectorAll<HTMLElement>("[data-column-number]") ?? [];
  expect(cells.length).toBeGreaterThan(0);
  return Object.fromEntries(
    [...cells].flatMap((cell) =>
      cell.dataset.change ? [[cell.dataset.columnNumber, cell.dataset.change]] : [],
    ),
  );
}
const expectMarks = (expected: Record<number, string>) =>
  vi.waitFor(() => expect(marks()).toEqual(expected));
const textArea = () => editorRoot()?.querySelector<HTMLElement>("[data-content]");
const showsText = (text: string) =>
  vi.waitFor(() => expect(textArea()?.textContent).toContain(text));
async function typeAtStart(keys: string) {
  // The editor becomes editable once its highlighter is ready.
  await getSyntaxHighlighterPromise("text");
  await vi.waitFor(() => expect(textArea()?.isContentEditable).toBe(true));
  // Panel focus lands here and passes to the editor with a caret.
  document.querySelector<HTMLElement>("[data-file-content-focus]")!.focus();
  await vi.waitFor(() => expect(editorRoot()?.activeElement === textArea()).toBe(true));
  await userEvent.keyboard(keys);
}

function setup(git: WorkspaceFile["git"] = { diff: CHANGED_PATCH }) {
  // The virtualizer needs the app's layout to know which lines are in view.
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  const explorerOpen = localStorage.getItem("t3code.fileExplorerOpen");
  localStorage.setItem("t3code.fileExplorerOpen", "false");
  environment += 1;
  workspace.onSave = undefined;
  workspace.savesLand = true;
  workspace.diffReads = [];
  workspace.repositories = [];
  workspace.files = { "notes.txt": { contents: CHANGED, git } };
  publishGitStatus({ headSha: "head-1" });
  return {
    [Symbol.dispose]() {
      style.remove();
      if (explorerOpen === null) localStorage.removeItem("t3code.fileExplorerOpen");
      else localStorage.setItem("t3code.fileExplorerOpen", explorerOpen);
    },
  };
}

describe("Git line marks in the file editor", () => {
  it("marks lines added, changed and deleted since HEAD, reading only the open file", async () => {
    using _workspace = setup();
    await using _screen = await render(panel());
    await expectMarks(CHANGED_MARKS);
    expect(workspace.diffReads).toEqual([
      {
        cwd: "/workspace",
        sourceKind: "working-tree",
        file: {
          path: "/workspace/notes.txt",
          previousPath: null,
          sourceKind: "working-tree",
        },
      },
    ]);
  });

  it("keeps marks beside their lines while typing and undoing", async () => {
    using _workspace = setup();
    workspace.savesLand = false;
    await using _screen = await render(panel());
    await expectMarks(CHANGED_MARKS);

    await typeAtStart("{Enter}");
    await expectMarks({ 1: "added", 2: "removed", 6: "modified", 18: "added" });
    const mod = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    await expectMarks(CHANGED_MARKS);
    expect(workspace.diffReads).toHaveLength(1);
  });

  it("reads Git again after a save", async () => {
    using _workspace = setup();
    await using _screen = await render(panel());
    await expectMarks(CHANGED_MARKS);
    const saved = new Promise<void>((resolve) => {
      workspace.onSave = (file) => {
        // The answer differs from the local guess, so it shows which one is painted.
        file.git = { diff: "" };
        resolve();
      };
    });

    await typeAtStart("x");
    await saved;
    await expectMarks({});
    expect(workspace.diffReads).toHaveLength(2);
    expect(textArea()?.textContent).toContain("xline1");
  });

  it("marks lines that scroll into view in a long file", async () => {
    using _workspace = setup();
    workspace.files["notes.txt"] = {
      contents: lines(...range(1, 2999), "changed", ...range(3001, 6000)),
      git: { diff: CHANGED_PATCH.replace(/@@[^]*/, "@@ -3000 +3000 @@\n-line3000\n+changed\n") },
    };
    await using _screen = await render(panel());
    await showsText("line1");
    await vi.waitFor(() => expect(workspace.diffReads).toHaveLength(1));
    expect(textArea()!.querySelector('[data-line="3000"]')).toBeNull();
    expect(marks()).toEqual({});
    const scroller = document.querySelector(".file-preview-virtualizer")!;
    scroller.scrollTop = scroller.scrollHeight / 2;
    await expectMarks({ 3000: "modified" });
  });

  it("reads Git again when an agent changes the workspace", async () => {
    using _workspace = setup();
    await using screen = await render(panel("notes.txt", "mutation-1"));
    await expectMarks(CHANGED_MARKS);
    workspace.files["notes.txt"]!.git = { diff: "" };
    await screen.rerender(panel("notes.txt", "mutation-2"));
    await expectMarks({});
  });

  it("reads Git once more when a commit moves HEAD, and not for other status updates", async () => {
    using _workspace = setup();
    await using screen = await render(panel());
    await expectMarks(CHANGED_MARKS);
    workspace.files["notes.txt"]!.git = { diff: "" };

    publishGitStatus({
      headSha: "head-1",
      aheadCount: 1,
      workingTree: { files: [], insertions: 9, deletions: 4 },
    });
    publishGitStatus({ headSha: "head-2" }, { cwd: "/other-project" });
    await screen.rerender(panel());
    expect(workspace.diffReads).toHaveLength(1);
    expect(marks()).toEqual(CHANGED_MARKS);

    publishGitStatus({ headSha: "head-2" });
    await expectMarks({});
    expect(workspace.diffReads).toHaveLength(2);
  });

  it("follows saves, undo and agent edits after a commit", async () => {
    using _workspace = setup();
    const file = workspace.files["notes.txt"]!;
    await using screen = await render(panel("notes.txt", "mutation-1"));
    await expectMarks(CHANGED_MARKS);
    file.git = { diff: "" };
    publishGitStatus({ headSha: "head-2" });
    await expectMarks({});

    // Each save compares with the new commit.
    const firstLineEdited = "@@ -1 +1 @@\n-line1\n+xline1\n";
    const patch = (hunk: string) => CHANGED_PATCH.replace(/@@[^]*/, hunk);
    workspace.onSave = (saved) => {
      saved.git = { diff: saved.contents === CHANGED ? "" : patch(firstLineEdited) };
    };
    await typeAtStart("x");
    await expectMarks({ 1: "modified" });
    const mod = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.keyboard(`{${mod}>}z{/${mod}}`);
    await vi.waitFor(() => expect(file.contents).toBe(CHANGED));
    await expectMarks({});

    file.git = { diff: patch("@@ -2,0 +3 @@\n+agent\n") };
    await screen.rerender(panel("notes.txt", "mutation-2"));
    await expectMarks({ 3: "added" });
  });

  it("follows the HEAD of a repository inside the workspace", async () => {
    using _workspace = setup();
    const nested = { cwd: "/workspace/nested", includeRemote: false };
    workspace.repositories = ["/workspace/nest", nested.cwd];
    workspace.files["nested/notes.txt"] = { contents: CHANGED, git: { diff: CHANGED_PATCH } };
    publishGitStatus({ headSha: "nested-1" }, nested);
    await using screen = await render(panel("nested/notes.txt"));
    await expectMarks(CHANGED_MARKS);
    workspace.files["nested/notes.txt"].git = { diff: "" };

    publishGitStatus({ headSha: "head-2" });
    await screen.rerender(panel("nested/notes.txt"));
    expect(workspace.diffReads).toHaveLength(1);

    publishGitStatus({ headSha: "nested-2" }, nested);
    await expectMarks({});
    expect(workspace.diffReads).toHaveLength(2);
  });

  it.each<[string, Parameters<typeof publishGitStatus>[0]]>([
    ["arrives after the file", { headSha: "head-1" }],
    ["fails", "failed"],
  ])("reads Git once when the repository status %s", async (_case, status) => {
    using _workspace = setup();
    environment += 1;
    await using _screen = await render(panel());
    await showsText("line1");
    expect(workspace.diffReads).toHaveLength(0);
    publishGitStatus(status);
    await expectMarks(CHANGED_MARKS);
    expect(workspace.diffReads).toHaveLength(1);
  });

  it("never shows one file's marks on another", async () => {
    using _workspace = setup();
    workspace.files["other.txt"] = { contents: lines(...range(101, 120)), git: "pending" };
    await using screen = await render(panel());
    await expectMarks(CHANGED_MARKS);
    await screen.rerender(panel("other.txt"));
    await showsText("line101");
    expect(marks()).toEqual({});
    await screen.rerender(panel());
    await expectMarks(CHANGED_MARKS);
  });

  it("keeps the last marks while the environment is offline", async () => {
    using _workspace = setup();
    await using screen = await render(panel("notes.txt", "mutation-1"));
    await expectMarks(CHANGED_MARKS);
    workspace.files["notes.txt"]!.git = "offline";
    await screen.rerender(panel("notes.txt", "mutation-2"));
    await vi.waitFor(() => expect(workspace.diffReads).toHaveLength(2));
    await expectMarks(CHANGED_MARKS);
  });

  it.each<[string, WorkspaceFile["git"]]>([
    ["outside Git", "none"],
    ["that Git ignores", { diff: "" }],
    ["offline", "offline"],
    ["with a patch cut at the size limit", { diff: CHANGED_PATCH, truncated: true }],
    ["that Git treats as binary", { diff: "Binary files a/notes.txt and b/notes.txt differ\n" }],
  ])("leaves a file %s editable and unmarked", async (_case, git) => {
    using _workspace = setup(git);
    await using _screen = await render(panel());
    await showsText("line1");
    await vi.waitFor(() => expect(workspace.diffReads).toHaveLength(1));
    await typeAtStart("x");
    await showsText("xline1");
    expect(marks()).toEqual({});
  });
});
