import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { scopedProjectKey, scopeProjectRef } from "../environment/scoped.ts";
import { SavedViewIdentity, savedViewNameError } from "../savedViews.ts";
import type { EnvironmentProject } from "./models.ts";
import { isPickableProjectMember, type ProjectGroup } from "./projectGrouping.ts";

export const PROJECT_PROFILE_COLORS = [
  "blue",
  "violet",
  "pink",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
] as const;

// Resolve IDs against the current client's libraries. A retired asset must not invalidate a profile.
const ProjectProfileAppearance = Schema.Struct({
  theme: Schema.optionalKey(Schema.String),
  accent: Schema.optionalKey(Schema.String),
  sidebarOtter: Schema.optionalKey(Schema.String),
  sidebarScene: Schema.optionalKey(Schema.String),
});
export type ProjectProfileAppearance = typeof ProjectProfileAppearance.Type;

export const PROJECT_PROFILE_ICONS = [
  "work",
  "home",
  "design",
  "labs",
  "code",
  "rocket",
  "music",
  "game",
] as const;
export type ProjectProfileIcon = (typeof PROJECT_PROFILE_ICONS)[number];

export const ProjectProfile = Schema.Struct({
  ...SavedViewIdentity.fields,
  icon: Schema.optionalKey(Schema.Literals(PROJECT_PROFILE_ICONS)),
  color: Schema.Literals(PROJECT_PROFILE_COLORS),
  appearance: Schema.optionalKey(ProjectProfileAppearance),
  projectKeys: Schema.Array(Schema.String),
});
export type ProjectProfile = typeof ProjectProfile.Type;

export interface ProjectProfileState {
  readonly projectProfiles: readonly ProjectProfile[];
  readonly activeProjectProfileId: string | null;
  readonly sidebarProjectScopeKeys: string[];
}

export type ProjectProfileAction =
  | { readonly type: "create"; readonly profile: ProjectProfile }
  | { readonly type: "rename"; readonly id: string; readonly name: string }
  | { readonly type: "set-icon"; readonly id: string; readonly icon: ProjectProfileIcon }
  | { readonly type: "recolor"; readonly id: string; readonly color: ProjectProfile["color"] }
  | {
      readonly type: "set-appearance";
      readonly id: string;
      readonly appearance: ProjectProfileAppearance;
    }
  | { readonly type: "reorder"; readonly id: string; readonly toIndex: number }
  | {
      readonly type: "set-membership";
      readonly id: string;
      readonly projectKeys: readonly string[];
    }
  | { readonly type: "delete"; readonly id: string }
  | { readonly type: "select"; readonly id: string | null }
  | { readonly type: "manual"; readonly projectKeys: readonly string[] };

function uniqueKeys(keys: readonly string[]): string[] {
  return [...new Set(keys.filter((key) => key.trim().length > 0))];
}

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

export function reduceProjectProfiles(
  state: ProjectProfileState,
  action: ProjectProfileAction,
): ProjectProfileState {
  const { projectProfiles, activeProjectProfileId, sidebarProjectScopeKeys } = state;
  if (action.type === "manual") {
    const keys = uniqueKeys(action.projectKeys);
    if (activeProjectProfileId === null && sameKeys(keys, sidebarProjectScopeKeys)) return state;
    return { ...state, activeProjectProfileId: null, sidebarProjectScopeKeys: keys };
  }
  if (action.type === "create") {
    const { id, name, color, projectKeys, appearance, icon } = action.profile;
    if (!id.trim() || projectProfiles.some((profile) => profile.id === id)) return state;
    if (savedViewNameError(name, projectProfiles)) return state;
    const profile = {
      id,
      name: name.trim(),
      color,
      projectKeys: uniqueKeys(projectKeys),
      ...(icon && { icon }),
      ...(appearance && { appearance }),
    };
    return { ...state, projectProfiles: [...projectProfiles, profile] };
  }
  const index = projectProfiles.findIndex((profile) => profile.id === action.id);
  if (action.type === "select") {
    if (action.id !== null && index === -1) return state;
    if (activeProjectProfileId === action.id && sidebarProjectScopeKeys.length === 0) return state;
    return {
      ...state,
      activeProjectProfileId: action.id,
      sidebarProjectScopeKeys: sidebarProjectScopeKeys.length === 0 ? sidebarProjectScopeKeys : [],
    };
  }
  const profile = projectProfiles[index];
  if (!profile) return state;
  const updated = [...projectProfiles];
  switch (action.type) {
    case "delete":
      updated.splice(index, 1);
      return {
        ...state,
        projectProfiles: updated,
        activeProjectProfileId:
          activeProjectProfileId === action.id ? null : activeProjectProfileId,
      };
    case "reorder": {
      const { toIndex } = action;
      if (
        !Number.isInteger(toIndex) ||
        toIndex < 0 ||
        toIndex >= projectProfiles.length ||
        toIndex === index
      ) {
        return state;
      }
      updated.splice(index, 1);
      updated.splice(toIndex, 0, profile);
      break;
    }
    case "rename": {
      const name = action.name.trim();
      if (profile.name === name || savedViewNameError(name, projectProfiles, profile.id)) {
        return state;
      }
      updated[index] = { ...profile, name };
      break;
    }
    case "set-icon":
      if (profile.icon === action.icon) return state;
      updated[index] = { ...profile, icon: action.icon };
      break;
    case "recolor":
      if (profile.color === action.color) return state;
      updated[index] = { ...profile, color: action.color };
      break;
    case "set-appearance": {
      if (Equal.equals(profile.appearance ?? {}, action.appearance)) return state;
      const { appearance: _, ...identity } = profile;
      updated[index] = Object.keys(action.appearance).length
        ? { ...identity, appearance: action.appearance }
        : identity;
      break;
    }
    case "set-membership": {
      const projectKeys = uniqueKeys(action.projectKeys);
      if (sameKeys(profile.projectKeys, projectKeys)) return state;
      updated[index] = { ...profile, projectKeys };
      break;
    }
  }
  return { ...state, projectProfiles: updated };
}

export type ProjectSelection =
  | { readonly kind: "all" }
  | { readonly kind: "manual"; readonly projectKeys: readonly string[] }
  | { readonly kind: "profile"; readonly profile: ProjectProfile };

export function projectSelection(state: ProjectProfileState): ProjectSelection {
  const profile = state.projectProfiles.find((entry) => entry.id === state.activeProjectProfileId);
  if (profile) return { kind: "profile", profile };
  return state.sidebarProjectScopeKeys.length
    ? { kind: "manual", projectKeys: state.sidebarProjectScopeKeys }
    : { kind: "all" };
}

export type ResolvedProjectScope = {
  readonly projectKeys: readonly string[];
  readonly unavailableProjectKeys: readonly string[];
  readonly projectRefs: readonly ScopedProjectRef[];
} & (
  | { readonly kind: "all"; readonly scopedProjectKeys: null }
  | { readonly kind: "manual" | "profile"; readonly scopedProjectKeys: ReadonlySet<string> }
);

/** Build once per project snapshot, then resolve the active filter and inactive badges against it. */
export function createProjectScopeResolver(input: {
  readonly groups: readonly Pick<ProjectGroup, "key" | "archived" | "memberProjectRefs">[];
  readonly projects: readonly Pick<EnvironmentProject, "environmentId" | "id" | "archivedAt">[];
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly resolveMissingKey?: (key: string) => string | null;
}) {
  const groups = new Map(input.groups.map((group) => [group.key, group]));
  const connected = new Set(input.connectedEnvironmentIds);
  // Grouping keeps historical IDs for the same checkout, including IDs absent from the picker.
  const available = new Set(
    input.projects
      .filter((project) => connected.has(project.environmentId) && isPickableProjectMember(project))
      .map((project) => scopedProjectKey(scopeProjectRef(project.environmentId, project.id))),
  );

  return function resolve(selection: ProjectSelection): ResolvedProjectScope {
    const keys =
      selection.kind === "all"
        ? groups.keys()
        : selection.kind === "manual"
          ? selection.projectKeys
          : selection.profile.projectKeys;
    const projectKeys = new Set<string>();
    const unavailableProjectKeys: string[] = [];
    const scopedProjectKeys = new Set<string>();
    const projectRefs: ScopedProjectRef[] = [];
    for (const key of keys) {
      const resolved =
        groups.has(key) || !input.resolveMissingKey ? key : input.resolveMissingKey(key);
      const group = resolved === null ? undefined : groups.get(resolved);
      if (!group || group.archived) {
        if (selection.kind === "profile") unavailableProjectKeys.push(key);
        // The manual picker keeps pending keys until all project snapshots are ready.
        if (selection.kind === "manual" && !group && resolved !== null) projectKeys.add(resolved);
        continue;
      }
      if (projectKeys.has(group.key)) continue;
      for (const ref of group.memberProjectRefs) {
        const scopedKey = scopedProjectKey(ref);
        if (selection.kind !== "manual" && !available.has(scopedKey)) continue;
        projectKeys.add(group.key);
        if (scopedProjectKeys.has(scopedKey)) continue;
        scopedProjectKeys.add(scopedKey);
        projectRefs.push(ref);
      }
      if (selection.kind === "profile" && !projectKeys.has(group.key))
        unavailableProjectKeys.push(key);
    }
    if (selection.kind === "manual" && projectKeys.size === 0) {
      return resolve({ kind: "all" });
    }
    if (selection.kind === "all") {
      return {
        kind: "all",
        scopedProjectKeys: null,
        projectRefs,
        projectKeys: [],
        unavailableProjectKeys,
      };
    }
    return {
      kind: selection.kind,
      scopedProjectKeys,
      projectRefs,
      projectKeys: [...projectKeys],
      unavailableProjectKeys,
    };
  };
}
