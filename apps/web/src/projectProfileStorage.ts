import {
  ProjectProfile,
  reduceProjectProfiles,
  type ProjectProfileAction,
  type ProjectProfileState,
} from "@t3tools/client-runtime/state/project-profiles";
import * as Schema from "effect/Schema";

export const PROJECT_PROFILES_KEY = "t3code:project-profiles:v1";
export const PROJECT_PROFILE_WINDOW_KEY = "t3code:project-profile-window:v1";

export const botTeamStorageKey = (profileId: string) => `t3code:profile-bots:v1:${profileId}`;

const ProjectProfileView = Schema.Struct({
  expandedById: Schema.Record(Schema.String, Schema.Boolean),
  scrollTop: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  anchor: Schema.optionalKey(Schema.Struct({ rowKey: Schema.String, offset: Schema.Finite })),
});
export type ProjectProfileView = typeof ProjectProfileView.Type;

export interface ProjectProfileWindow extends ProjectProfileState {
  readonly recentProjectProfileIds: readonly (string | null)[];
  readonly projectProfileViews: ReadonlyMap<string | null, ProjectProfileView>;
}

const isProfile = Schema.is(ProjectProfile);
const isSelection = Schema.is(
  Schema.Struct({
    activeProjectProfileId: Schema.NullOr(Schema.NonEmptyString),
    sidebarProjectScopeKeys: Schema.Array(Schema.NonEmptyString),
    views: Schema.optionalKey(Schema.Unknown),
    recent: Schema.optionalKey(Schema.Unknown),
  }),
);
const isRecentIds = Schema.is(Schema.Array(Schema.NullOr(Schema.NonEmptyString)));
const isViewEntry = Schema.is(Schema.Tuple([Schema.NullOr(Schema.String), ProjectProfileView]));

function readWindowSelection() {
  try {
    const raw = window.sessionStorage.getItem(PROJECT_PROFILE_WINDOW_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isSelection(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readProfiles(previous: readonly ProjectProfile[] = []): readonly ProjectProfile[] {
  let data: unknown;
  try {
    const raw = window.localStorage.getItem(PROJECT_PROFILES_KEY);
    if (raw === null) return [];
    if (raw === JSON.stringify(previous)) return previous;
    data = JSON.parse(raw);
  } catch {
    return previous;
  }
  if (!Array.isArray(data)) return [];
  let state: ProjectProfileState = {
    projectProfiles: [],
    activeProjectProfileId: null,
    sidebarProjectScopeKeys: [],
  };
  for (const profile of data) {
    if (isProfile(profile)) state = reduceProjectProfiles(state, { type: "create", profile });
  }
  return state.projectProfiles;
}

function reconcileProfiles(
  state: ProjectProfileWindow,
  projectProfiles: readonly ProjectProfile[],
): ProjectProfileWindow {
  const ids = new Set(projectProfiles.map((profile) => profile.id));
  const active = state.activeProjectProfileId;
  const activeProjectProfileId = active !== null && ids.has(active) ? active : null;
  const recentProjectProfileIds = state.recentProjectProfileIds.filter(
    (id) => id === null || ids.has(id),
  );
  return {
    ...state,
    projectProfiles,
    activeProjectProfileId,
    recentProjectProfileIds: state.sidebarProjectScopeKeys.length
      ? recentProjectProfileIds
      : [...new Set([activeProjectProfileId, ...recentProjectProfileIds])],
    projectProfileViews: new Map(
      [...state.projectProfileViews].filter(([id]) => id === null || ids.has(id)),
    ),
  };
}

export function readProjectProfileWindow(manualKeys: string[]): ProjectProfileWindow {
  const selection = readWindowSelection();
  const activeProjectProfileId = selection?.activeProjectProfileId ?? null;
  const views = Array.isArray(selection?.views) ? selection.views.filter(isViewEntry) : [];
  return reconcileProfiles(
    {
      projectProfiles: [],
      activeProjectProfileId,
      sidebarProjectScopeKeys:
        activeProjectProfileId === null
          ? [...new Set(selection?.sidebarProjectScopeKeys ?? manualKeys)]
          : [],
      projectProfileViews: new Map(views),
      recentProjectProfileIds: isRecentIds(selection?.recent) ? [...new Set(selection.recent)] : [],
    },
    readProfiles(),
  );
}

export function persistProjectProfileWindow(state: ProjectProfileWindow): void {
  try {
    window.sessionStorage.setItem(
      PROJECT_PROFILE_WINDOW_KEY,
      JSON.stringify({
        activeProjectProfileId: state.activeProjectProfileId,
        sidebarProjectScopeKeys: state.sidebarProjectScopeKeys,
        views: [...state.projectProfileViews],
        recent: state.recentProjectProfileIds,
      }),
    );
  } catch {}
}

export function refreshProjectProfiles(state: ProjectProfileWindow): ProjectProfileWindow {
  const profiles = readProfiles(state.projectProfiles);
  return profiles === state.projectProfiles ? state : reconcileProfiles(state, profiles);
}

export function applyProjectProfileAction(
  state: ProjectProfileWindow,
  action: ProjectProfileAction,
): ProjectProfileWindow {
  // Another window can write before its storage event reaches this one.
  const current =
    action.type === "select" || action.type === "manual" ? state : refreshProjectProfiles(state);
  const next = reduceProjectProfiles(current, action);
  if (next === current) return current;
  if (next.projectProfiles !== current.projectProfiles) {
    try {
      window.localStorage.setItem(PROJECT_PROFILES_KEY, JSON.stringify(next.projectProfiles));
      if (action.type === "delete") window.localStorage.removeItem(botTeamStorageKey(action.id));
    } catch {}
  }
  const updated = {
    ...next,
    projectProfileViews: current.projectProfileViews,
    recentProjectProfileIds:
      action.type === "select"
        ? [...new Set([action.id, ...current.recentProjectProfileIds])]
        : current.recentProjectProfileIds,
  };
  return action.type === "delete" ? reconcileProfiles(updated, next.projectProfiles) : updated;
}
