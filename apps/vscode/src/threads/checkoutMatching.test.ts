import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { matchWorkspaceCheckouts } from "./checkoutMatching.ts";
import { compareLocalPaths, normalizeLocalPath } from "./paths.ts";
import { canRestoreThreadSelection, createPersistedThreadSelection } from "./selection.ts";
import { deriveCheckoutThreads, scopeShellSnapshot } from "./threadList.ts";
import {
  FIXTURE_ENV_LOCAL,
  FIXTURE_ENV_OTHER,
  makeProjectShell,
  makeShellSnapshot,
  makeThreadShell,
} from "./testFixtures.ts";

describe("normalizeLocalPath and compareLocalPaths", () => {
  it("matches Finder's resolved macOS temporary paths to server checkout paths only on macOS", () => {
    const compare = (platform: "linux" | "darwin", root: string) =>
      compareLocalPaths(
        normalizeLocalPath("/private/" + root + "/repo", { platform })!,
        normalizeLocalPath("/" + root + "/repo", { platform })!,
      ).kind;
    expect(compare("darwin", "tmp")).toBe("exact");
    expect(compare("darwin", "var")).toBe("exact");
    expect(compare("darwin", "tmp-other")).toBe("unrelated");
    expect(compare("linux", "tmp")).toBe("unrelated");
  });

  it("enforces path boundaries so sibling prefixes never match", () => {
    const options = { platform: "darwin" as const };
    const checkout = normalizeLocalPath("/Users/dev/loopy", options)!;
    const sibling = normalizeLocalPath("/Users/dev/loopy-2", options)!;
    const child = normalizeLocalPath("/Users/dev/loopy/apps/web/", options)!;

    expect(compareLocalPaths(sibling, checkout)).toEqual({ kind: "unrelated" });
    expect(compareLocalPaths(child, checkout)).toEqual({
      kind: "descendant",
      checkoutDepth: 3,
      relativeDepth: 2,
    });
  });

  it("handles platform conventions across macOS (NFC + case), Linux (case-sensitive), and Windows (drives + UNC)", () => {
    // macOS NFD vs NFC and default case-insensitivity
    const nfd = normalizeLocalPath("/Users/Dev/Cafe\u0301/Loopy/", { platform: "darwin" })!;
    const nfc = normalizeLocalPath("/users/dev/caf\u00e9/loopy", { platform: "darwin" })!;
    expect(compareLocalPaths(nfd, nfc).kind).toBe("exact");

    // Linux case-sensitivity keeps distinct directories separate
    const linuxUpper = normalizeLocalPath("/home/dev/Loopy", { platform: "linux" })!;
    const linuxLower = normalizeLocalPath("/home/dev/loopy", { platform: "linux" })!;
    expect(compareLocalPaths(linuxUpper, linuxLower)).toEqual({ kind: "unrelated" });

    // Windows drive paths, slash-prefixed URI paths, extended-length prefix, and boundaries
    const winCheckout = normalizeLocalPath("C:\\Users\\Dev\\Loopy\\", { platform: "win32" })!;
    const winUriFolder = normalizeLocalPath("/c:/users/dev/loopy/apps/../", {
      platform: "win32",
    })!;
    const winExtended = normalizeLocalPath("\\\\?\\C:\\Users\\Dev\\Loopy\\apps\\web", {
      platform: "win32",
    })!;
    const winSibling = normalizeLocalPath("C:\\Users\\Dev\\Loopy-wt", { platform: "win32" })!;
    expect(compareLocalPaths(winUriFolder, winCheckout).kind).toBe("exact");
    expect(compareLocalPaths(winExtended, winCheckout).kind).toBe("descendant");
    expect(compareLocalPaths(winSibling, winCheckout)).toEqual({ kind: "unrelated" });

    // Windows UNC share boundaries
    const uncCheckout = normalizeLocalPath("\\\\wsl.localhost\\Ubuntu\\src\\loopy", {
      platform: "win32",
    })!;
    const uncExtended = normalizeLocalPath(
      "\\\\?\\UNC\\WSL.LOCALHOST\\ubuntu\\src\\loopy\\packages",
      { platform: "win32" },
    )!;
    const uncOtherShare = normalizeLocalPath("\\\\wsl.localhost\\Ubuntu2\\src\\loopy", {
      platform: "win32",
    })!;
    expect(compareLocalPaths(uncExtended, uncCheckout).kind).toBe("descendant");
    expect(compareLocalPaths(uncOtherShare, uncCheckout)).toEqual({ kind: "unrelated" });
  });
});

describe("matchWorkspaceCheckouts", () => {
  const pathOptions = { platform: "darwin" as const };

  it("keeps main checkout and sibling worktree conversations distinct even when projects share a folder name", () => {
    const snapshot = makeShellSnapshot({
      projects: [
        makeProjectShell({
          id: "proj-work",
          title: "loopy",
          workspaceRoot: "/Users/dev/work/loopy",
        }),
        makeProjectShell({
          id: "proj-personal",
          title: "loopy",
          workspaceRoot: "/Users/dev/personal/loopy",
        }),
      ],
      threads: [
        makeThreadShell({
          id: "thread-work-main",
          projectId: "proj-work",
          title: "Main checkout thread",
          updatedAt: "2026-06-20T02:00:00.000Z",
        }),
        makeThreadShell({
          id: "thread-work-wt",
          projectId: "proj-work",
          title: "Sibling worktree thread",
          branch: "feat/vscode",
          worktreePath: "/Users/dev/work/loopy-wt",
          updatedAt: "2026-06-20T03:00:00.000Z",
        }),
        makeThreadShell({
          id: "thread-personal-main",
          projectId: "proj-personal",
          title: "Personal repo thread",
          updatedAt: "2026-06-20T04:00:00.000Z",
        }),
      ],
    });
    const scoped = scopeShellSnapshot(FIXTURE_ENV_LOCAL, snapshot);

    const workMainMatch = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/work/loopy" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    });
    expect(workMainMatch.kind).toBe("matched");
    expect(workMainMatch.activeCheckout?.projectId).toBe("proj-work");
    expect(workMainMatch.activeCheckout?.kind).toBe("project");
    const workMainThreads = deriveCheckoutThreads({
      activeCheckout: workMainMatch.activeCheckout!,
      threads: scoped.threads,
      pathOptions,
    });
    expect(workMainThreads.map((t) => t.threadId)).toEqual(["thread-work-main"]);

    const siblingWtMatch = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/work/loopy-wt" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    });
    expect(siblingWtMatch.kind).toBe("matched");
    expect(siblingWtMatch.activeCheckout?.kind).toBe("worktree");
    expect(siblingWtMatch.activeCheckout?.branch).toBe("feat/vscode");
    const siblingWtThreads = deriveCheckoutThreads({
      activeCheckout: siblingWtMatch.activeCheckout!,
      threads: scoped.threads,
      pathOptions,
    });
    expect(siblingWtThreads.map((t) => t.threadId)).toEqual(["thread-work-wt"]);

    // Never matches on folder/repository name alone
    const unmatchedSameName = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/scratch/loopy" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    });
    expect(unmatchedSameName.kind).toBe("no-matching-project");
  });

  it("prefers exact checkout match and deepest descendant over containing parent project root", () => {
    const snapshot = makeShellSnapshot({
      projects: [
        makeProjectShell({
          id: "proj-main",
          title: "loopy",
          workspaceRoot: "/Users/dev/loopy",
        }),
      ],
      threads: [
        makeThreadShell({
          id: "thread-main",
          projectId: "proj-main",
          title: "Main thread",
        }),
        makeThreadShell({
          id: "thread-nested-wt",
          projectId: "proj-main",
          title: "Nested worktree thread",
          branch: "feat/nested",
          worktreePath: "/Users/dev/loopy/.worktrees/nested",
        }),
      ],
    });
    const scoped = scopeShellSnapshot(FIXTURE_ENV_LOCAL, snapshot);

    const exactNested = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/loopy/.worktrees/nested" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    });
    expect(exactNested.kind).toBe("matched");
    expect(exactNested.activeCheckout?.kind).toBe("worktree");
    expect(exactNested.activeCheckout?.threadIds).toEqual(["thread-nested-wt"]);

    const nestedSubfolder = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/loopy/.worktrees/nested/apps/web" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    });
    expect(nestedSubfolder.kind).toBe("matched");
    expect(nestedSubfolder.activeCheckout?.kind).toBe("worktree");
    expect(nestedSubfolder.activeCheckout?.relation).toBe("descendant");

    // Optional realPath resolves symlinked checkouts (for example macOS /var -> /private/var)
    const symlinkMatch = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/tmp/symlink-to-loopy", realPath: "/Users/dev/loopy" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    });
    expect(symlinkMatch.kind).toBe("matched");
    expect(symlinkMatch.activeCheckout?.kind).toBe("project");
    expect(symlinkMatch.activeCheckout?.relation).toBe("exact");
  });

  it("reports ambiguous matches for multi-root workspaces with disambiguated labels and respects user choice", () => {
    const snapshot = makeShellSnapshot({
      projects: [
        makeProjectShell({
          id: "proj-work",
          title: "app",
          workspaceRoot: "/Users/dev/work/app",
        }),
        makeProjectShell({
          id: "proj-personal",
          title: "app",
          workspaceRoot: "/Users/dev/personal/app",
        }),
      ],
      threads: [
        makeThreadShell({ id: "t-work", projectId: "proj-work", title: "Work" }),
        makeThreadShell({ id: "t-personal", projectId: "proj-personal", title: "Personal" }),
      ],
    });
    const scoped = scopeShellSnapshot(FIXTURE_ENV_LOCAL, snapshot);

    const ambiguous = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/work/app" }, { path: "/Users/dev/personal/app" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    });
    expect(ambiguous.kind).toBe("ambiguous");
    expect(ambiguous.requiresChoice).toBe(true);
    expect(ambiguous.activeCheckout).toBeNull();
    expect(ambiguous.candidates.map((c) => c.label).sort()).toEqual([
      "app (personal/app)",
      "app (work/app)",
    ]);

    const chosenKey = ambiguous.candidates.find((c) => c.projectId === "proj-work")!.checkoutKey;
    const chosen = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/work/app" }, { path: "/Users/dev/personal/app" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
      preferredCheckoutKey: chosenKey,
    });
    expect(chosen.kind).toBe("ambiguous");
    expect(chosen.requiresChoice).toBe(false);
    expect(chosen.activeCheckout?.projectId).toBe("proj-work");
  });

  it("scopes lookups strictly to the connected environment and distinguishes empty vs unsupported workspaces", () => {
    const otherEnv = scopeShellSnapshot(
      FIXTURE_ENV_OTHER,
      makeShellSnapshot({
        projects: [
          makeProjectShell({
            id: "proj-other",
            title: "loopy",
            workspaceRoot: "/Users/dev/loopy",
          }),
        ],
        threads: [makeThreadShell({ id: "t-other", projectId: "proj-other" })],
      }),
    );

    const wrongEnv = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/loopy" }],
      projects: otherEnv.projects,
      threads: otherEnv.threads,
      pathOptions,
    });
    expect(wrongEnv.kind).toBe("no-matching-project");

    const empty = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [],
      projects: [],
      threads: [],
      pathOptions,
    });
    expect(empty.kind).toBe("empty-workspace");

    const remoteOnly = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/loopy", scheme: "vscode-remote" }],
      projects: [],
      threads: [],
      pathOptions,
    });
    expect(remoteOnly.kind).toBe("unsupported-workspace");
  });

  it("only restores persisted thread selection for the exact same environment and checkout", () => {
    const snapshot = makeShellSnapshot({
      projects: [
        makeProjectShell({
          id: "proj-main",
          title: "loopy",
          workspaceRoot: "/Users/dev/loopy",
        }),
      ],
      threads: [
        makeThreadShell({ id: "t-main", projectId: "proj-main" }),
        makeThreadShell({
          id: "t-wt",
          projectId: "proj-main",
          worktreePath: "/Users/dev/loopy-wt",
        }),
      ],
    });
    const scoped = scopeShellSnapshot(FIXTURE_ENV_LOCAL, snapshot);
    const mainCheckout = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/loopy" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    }).activeCheckout!;
    const wtCheckout = matchWorkspaceCheckouts({
      environmentId: FIXTURE_ENV_LOCAL,
      workspaceFolders: [{ path: "/Users/dev/loopy-wt" }],
      projects: scoped.projects,
      threads: scoped.threads,
      pathOptions,
    }).activeCheckout!;

    const saved = createPersistedThreadSelection(mainCheckout, ThreadId.make("t-main"));
    expect(canRestoreThreadSelection(saved, FIXTURE_ENV_LOCAL, mainCheckout)).toBe(true);
    expect(canRestoreThreadSelection(saved, FIXTURE_ENV_LOCAL, wtCheckout)).toBe(false);
    expect(canRestoreThreadSelection(saved, FIXTURE_ENV_OTHER, mainCheckout)).toBe(false);
  });
});
