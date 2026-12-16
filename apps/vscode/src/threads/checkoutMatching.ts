import { t } from "../strings";
import {
  isListedThreadLineage,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";

import {
  compareLocalPaths,
  disambiguatePathLabels,
  localPathDisplayBasename,
  normalizeLocalPath,
  type NormalizedLocalPath,
  type PathNormalizationOptions,
  type PathRelation,
} from "./paths.ts";

export interface WorkspaceFolderInput {
  /** Local filesystem path (for example `vscode.WorkspaceFolder.uri.fsPath`). */
  readonly path: string;
  /** Optional symlink-resolved path when the host resolves real paths for folders. */
  readonly realPath?: string | null;
  readonly name?: string;
  readonly uri?: string;
  /** URI scheme such as `"file"`; non-file schemes are treated as non-local. */
  readonly scheme?: string;
}

export type CheckoutKind = "project" | "worktree";
export type CheckoutMatchRelation = "exact" | "descendant";

export interface CheckoutCandidate {
  readonly checkoutKey: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly projectWorkspaceRoot: string;
  readonly kind: CheckoutKind;
  readonly checkoutPath: string;
  readonly normalizedCheckoutPath: string;
  readonly worktreePath: string | null;
  readonly branch: string | null;
  readonly threadIds: ReadonlyArray<ThreadId>;
  readonly latestActivityAt: string | null;
}

export interface MatchedCheckout extends CheckoutCandidate {
  readonly relation: CheckoutMatchRelation;
  readonly checkoutDepth: number;
  readonly matchedFolderPaths: ReadonlyArray<string>;
  /** Short title suitable for a sidebar header or checkout picker. */
  readonly label: string;
  /** Secondary path/branch detail that disambiguates sibling worktrees and same-named folders. */
  readonly detail: string;
}

export type WorkspaceCheckoutResolution =
  | {
      readonly kind: "empty-workspace";
      readonly environmentId: EnvironmentId;
      readonly activeCheckout: null;
      readonly candidates: ReadonlyArray<MatchedCheckout>;
      readonly requiresChoice: false;
    }
  | {
      readonly kind: "unsupported-workspace";
      readonly environmentId: EnvironmentId;
      readonly activeCheckout: null;
      readonly candidates: ReadonlyArray<MatchedCheckout>;
      readonly requiresChoice: false;
    }
  | {
      readonly kind: "no-matching-project";
      readonly environmentId: EnvironmentId;
      readonly activeCheckout: null;
      readonly candidates: ReadonlyArray<MatchedCheckout>;
      readonly requiresChoice: false;
    }
  | {
      readonly kind: "matched";
      readonly environmentId: EnvironmentId;
      readonly activeCheckout: MatchedCheckout;
      readonly candidates: ReadonlyArray<MatchedCheckout>;
      readonly requiresChoice: false;
    }
  | {
      readonly kind: "ambiguous";
      readonly environmentId: EnvironmentId;
      readonly activeCheckout: MatchedCheckout | null;
      readonly candidates: ReadonlyArray<MatchedCheckout>;
      readonly requiresChoice: boolean;
    };

export function makeCheckoutKey(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  normalizedCheckoutPath: string,
): string {
  return JSON.stringify([environmentId, projectId, normalizedCheckoutPath]);
}

function isLocalWorkspaceFolder(folder: WorkspaceFolderInput): boolean {
  return folder.scheme === undefined || folder.scheme === "file";
}

function maxIso(left: string | null, right: string | null): string | null {
  if (left === null) return right;
  if (right === null) return left;
  return right > left ? right : left;
}

interface InternalCheckoutCandidate {
  readonly checkoutKey: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly projectTitle: string;
  readonly projectWorkspaceRoot: string;
  readonly kind: CheckoutKind;
  readonly checkoutPath: string;
  readonly normalized: NormalizedLocalPath;
  readonly worktreePath: string | null;
  branch: string | null;
  branchUpdatedAt: string | null;
  readonly threadIds: ThreadId[];
  latestActivityAt: string | null;
}

function buildCheckoutCandidates(input: {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pathOptions: PathNormalizationOptions;
}): ReadonlyArray<InternalCheckoutCandidate> {
  const activeProjectsById = new Map<
    ProjectId,
    { readonly project: EnvironmentProject; readonly normalizedRoot: NormalizedLocalPath }
  >();
  const candidatesByKey = new Map<string, InternalCheckoutCandidate>();

  for (const project of input.projects) {
    if (project.environmentId !== input.environmentId) continue;
    if (project.archivedAt != null) continue;
    const normalizedRoot = normalizeLocalPath(project.workspaceRoot, input.pathOptions);
    if (normalizedRoot === null) continue;
    activeProjectsById.set(project.id, { project, normalizedRoot });
    const checkoutKey = makeCheckoutKey(input.environmentId, project.id, normalizedRoot.key);
    candidatesByKey.set(checkoutKey, {
      checkoutKey,
      environmentId: input.environmentId,
      projectId: project.id,
      projectTitle: project.title,
      projectWorkspaceRoot: project.workspaceRoot,
      kind: "project",
      checkoutPath: project.workspaceRoot,
      normalized: normalizedRoot,
      worktreePath: null,
      branch: null,
      branchUpdatedAt: null,
      threadIds: [],
      latestActivityAt: null,
    });
  }

  for (const thread of input.threads) {
    if (thread.environmentId !== input.environmentId) continue;
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    if (!isListedThreadLineage(thread.lineage)) continue;

    const projectEntry = activeProjectsById.get(thread.projectId);
    if (projectEntry === undefined) continue;

    const rawCheckoutPath = thread.worktreePath ?? projectEntry.project.workspaceRoot;
    const normalizedCheckout = normalizeLocalPath(rawCheckoutPath, input.pathOptions);
    if (normalizedCheckout === null) continue;

    const isMainCheckout = normalizedCheckout.key === projectEntry.normalizedRoot.key;
    const checkoutKey = makeCheckoutKey(
      input.environmentId,
      projectEntry.project.id,
      normalizedCheckout.key,
    );
    let candidate = candidatesByKey.get(checkoutKey);
    if (candidate === undefined) {
      candidate = {
        checkoutKey,
        environmentId: input.environmentId,
        projectId: projectEntry.project.id,
        projectTitle: projectEntry.project.title,
        projectWorkspaceRoot: projectEntry.project.workspaceRoot,
        kind: isMainCheckout ? "project" : "worktree",
        checkoutPath: isMainCheckout ? projectEntry.project.workspaceRoot : rawCheckoutPath,
        normalized: normalizedCheckout,
        worktreePath: isMainCheckout ? null : rawCheckoutPath,
        branch: null,
        branchUpdatedAt: null,
        threadIds: [],
        latestActivityAt: null,
      };
      candidatesByKey.set(checkoutKey, candidate);
    }

    candidate.threadIds.push(thread.id);
    candidate.latestActivityAt = maxIso(candidate.latestActivityAt, thread.updatedAt);
    if (
      thread.branch !== null &&
      (candidate.branchUpdatedAt === null || thread.updatedAt >= candidate.branchUpdatedAt)
    ) {
      candidate.branch = thread.branch;
      candidate.branchUpdatedAt = thread.updatedAt;
    }
  }

  return [...candidatesByKey.values()];
}

function bestRelationForFolder(
  folderPaths: ReadonlyArray<NormalizedLocalPath>,
  checkout: NormalizedLocalPath,
): PathRelation {
  let best: PathRelation = { kind: "unrelated" };
  for (const folderPath of folderPaths) {
    const relation = compareLocalPaths(folderPath, checkout);
    if (relation.kind === "exact") return relation;
    if (
      relation.kind === "descendant" &&
      (best.kind === "unrelated" ||
        (best.kind === "descendant" && relation.checkoutDepth > best.checkoutDepth))
    ) {
      best = relation;
    }
  }
  return best;
}

function compareMatchedCandidates(left: MatchedCheckout, right: MatchedCheckout): number {
  if (left.relation !== right.relation) {
    return left.relation === "exact" ? -1 : 1;
  }
  if (left.checkoutDepth !== right.checkoutDepth) {
    return right.checkoutDepth - left.checkoutDepth;
  }
  if (left.kind !== right.kind) {
    return left.kind === "worktree" ? -1 : 1;
  }
  if (left.latestActivityAt !== right.latestActivityAt) {
    if (left.latestActivityAt === null) return 1;
    if (right.latestActivityAt === null) return -1;
    return right.latestActivityAt.localeCompare(left.latestActivityAt);
  }
  return (
    left.normalizedCheckoutPath.localeCompare(right.normalizedCheckoutPath) ||
    left.projectId.localeCompare(right.projectId)
  );
}

function formatCheckoutLabels(
  entries: ReadonlyArray<{
    readonly candidate: InternalCheckoutCandidate;
    readonly relation: CheckoutMatchRelation;
    readonly checkoutDepth: number;
    readonly matchedFolderPaths: ReadonlyArray<string>;
  }>,
): ReadonlyArray<MatchedCheckout> {
  const pathSuffixByKey = disambiguatePathLabels(
    entries.map((entry) => ({
      id: entry.candidate.checkoutKey,
      normalized: entry.candidate.normalized,
    })),
  );
  const baseLabelCounts = new Map<string, number>();
  const baseLabels = entries.map(({ candidate }) => {
    const base =
      candidate.kind === "worktree"
        ? `${candidate.projectTitle} (${candidate.branch ?? localPathDisplayBasename(candidate.checkoutPath)})`
        : candidate.projectTitle;
    baseLabelCounts.set(base, (baseLabelCounts.get(base) ?? 0) + 1);
    return base;
  });

  return entries
    .map((entry, index): MatchedCheckout => {
      const { candidate } = entry;
      const baseLabel = baseLabels[index]!;
      const disambiguatedPath =
        pathSuffixByKey.get(candidate.checkoutKey) ?? candidate.normalized.displayPath;
      const duplicateBase = (baseLabelCounts.get(baseLabel) ?? 0) > 1;
      const label = duplicateBase ? `${baseLabel} (${disambiguatedPath})` : baseLabel;
      const roleLabel =
        candidate.kind === "worktree"
          ? candidate.branch !== null
            ? `${t("Worktree")} · ${candidate.branch}`
            : t("Worktree")
          : t("Main checkout");
      const detail = `${roleLabel} · ${disambiguatedPath}`;

      return {
        checkoutKey: candidate.checkoutKey,
        environmentId: candidate.environmentId,
        projectId: candidate.projectId,
        projectTitle: candidate.projectTitle,
        projectWorkspaceRoot: candidate.projectWorkspaceRoot,
        kind: candidate.kind,
        checkoutPath: candidate.checkoutPath,
        normalizedCheckoutPath: candidate.normalized.key,
        worktreePath: candidate.worktreePath,
        branch: candidate.branch,
        threadIds: candidate.threadIds,
        latestActivityAt: candidate.latestActivityAt,
        relation: entry.relation,
        checkoutDepth: entry.checkoutDepth,
        matchedFolderPaths: entry.matchedFolderPaths,
        label,
        detail,
      };
    })
    .sort(compareMatchedCandidates);
}

/**
 * Matches open VS Code workspace folders to checkouts in the connected environment.
 * Always matches by normalized local path (never by folder or repository name alone),
 * prefers exact matches over containing parent checkouts, and keeps sibling worktrees distinct.
 */
export function matchWorkspaceCheckouts(input: {
  readonly environmentId: EnvironmentId;
  readonly workspaceFolders: ReadonlyArray<WorkspaceFolderInput>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pathOptions: PathNormalizationOptions;
  readonly preferredCheckoutKey?: string | null;
}): WorkspaceCheckoutResolution {
  if (input.workspaceFolders.length === 0) {
    return {
      kind: "empty-workspace",
      environmentId: input.environmentId,
      activeCheckout: null,
      candidates: [],
      requiresChoice: false,
    };
  }

  const normalizedFolders: Array<{
    readonly rawPath: string;
    readonly paths: ReadonlyArray<NormalizedLocalPath>;
  }> = [];
  for (const folder of input.workspaceFolders) {
    if (!isLocalWorkspaceFolder(folder)) continue;
    const paths: NormalizedLocalPath[] = [];
    const primary = normalizeLocalPath(folder.path, input.pathOptions);
    if (primary !== null) paths.push(primary);
    if (folder.realPath) {
      const resolved = normalizeLocalPath(folder.realPath, input.pathOptions);
      if (resolved !== null && resolved.key !== primary?.key) {
        paths.push(resolved);
      }
    }
    if (paths.length > 0) {
      normalizedFolders.push({ rawPath: folder.path, paths });
    }
  }

  if (normalizedFolders.length === 0) {
    return {
      kind: "unsupported-workspace",
      environmentId: input.environmentId,
      activeCheckout: null,
      candidates: [],
      requiresChoice: false,
    };
  }

  const candidates = buildCheckoutCandidates({
    environmentId: input.environmentId,
    projects: input.projects,
    threads: input.threads,
    pathOptions: input.pathOptions,
  });

  const matchedByKey = new Map<
    string,
    {
      readonly candidate: InternalCheckoutCandidate;
      relation: CheckoutMatchRelation;
      checkoutDepth: number;
      readonly matchedFolderPaths: Set<string>;
    }
  >();

  for (const folder of normalizedFolders) {
    const exactMatches: Array<{
      readonly candidate: InternalCheckoutCandidate;
      readonly checkoutDepth: number;
    }> = [];
    let deepestDescendantDepth = -1;
    let descendantMatches: Array<{
      readonly candidate: InternalCheckoutCandidate;
      readonly checkoutDepth: number;
    }> = [];

    for (const candidate of candidates) {
      const relation = bestRelationForFolder(folder.paths, candidate.normalized);
      if (relation.kind === "exact") {
        exactMatches.push({ candidate, checkoutDepth: relation.checkoutDepth });
        continue;
      }
      if (relation.kind === "descendant" && exactMatches.length === 0) {
        if (relation.checkoutDepth > deepestDescendantDepth) {
          deepestDescendantDepth = relation.checkoutDepth;
          descendantMatches = [{ candidate, checkoutDepth: relation.checkoutDepth }];
        } else if (relation.checkoutDepth === deepestDescendantDepth) {
          descendantMatches.push({ candidate, checkoutDepth: relation.checkoutDepth });
        }
      }
    }

    const winners =
      exactMatches.length > 0
        ? exactMatches.map((match) => ({ ...match, relation: "exact" as const }))
        : descendantMatches.map((match) => ({ ...match, relation: "descendant" as const }));

    for (const winner of winners) {
      const existing = matchedByKey.get(winner.candidate.checkoutKey);
      if (existing === undefined) {
        matchedByKey.set(winner.candidate.checkoutKey, {
          candidate: winner.candidate,
          relation: winner.relation,
          checkoutDepth: winner.checkoutDepth,
          matchedFolderPaths: new Set([folder.rawPath]),
        });
      } else {
        if (winner.relation === "exact") {
          existing.relation = "exact";
        }
        existing.checkoutDepth = Math.max(existing.checkoutDepth, winner.checkoutDepth);
        existing.matchedFolderPaths.add(folder.rawPath);
      }
    }
  }

  if (matchedByKey.size === 0) {
    return {
      kind: "no-matching-project",
      environmentId: input.environmentId,
      activeCheckout: null,
      candidates: [],
      requiresChoice: false,
    };
  }

  const matched = formatCheckoutLabels(
    [...matchedByKey.values()].map((entry) => ({
      candidate: entry.candidate,
      relation: entry.relation,
      checkoutDepth: entry.checkoutDepth,
      matchedFolderPaths: [...entry.matchedFolderPaths],
    })),
  );

  if (matched.length === 1) {
    return {
      kind: "matched",
      environmentId: input.environmentId,
      activeCheckout: matched[0]!,
      candidates: matched,
      requiresChoice: false,
    };
  }

  const preferred =
    input.preferredCheckoutKey != null
      ? (matched.find((candidate) => candidate.checkoutKey === input.preferredCheckoutKey) ?? null)
      : null;

  return {
    kind: "ambiguous",
    environmentId: input.environmentId,
    activeCheckout: preferred,
    candidates: matched,
    requiresChoice: preferred === null,
  };
}
