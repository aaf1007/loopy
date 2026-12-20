import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { ProjectProfile } from "@t3tools/client-runtime/state/project-profiles";

import { getClientSettings, subscribeClientSettings } from "../../hooks/useSettings";
import { appAtomRegistry, subscribeAtomChanges } from "../../rpc/atomRegistry";
import {
  buildSidebarProjectSnapshots,
  createSidebarProjectScopeResolver,
} from "../../sidebarProjectGrouping";
import { readPrimaryEnvironmentId } from "../../state/environments";
import { environmentProjects } from "../../state/projects";
import { liveShellEnvironmentIdsAtom } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { useUiStateStore } from "../../uiStateStore";
import {
  catchUp,
  departure,
  isVisit,
  profileActivity,
  recapRows,
  type Recap,
  type Visit,
} from "./profileCatchUp.logic";

const prefix = "t3code:profile-visit:v1:";

function load(key: string): Visit {
  try {
    const data: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (isVisit(data)) return data;
  } catch {}
  return { departure: null, latest: null };
}

function save(key: string, visit: Visit | null): void {
  try {
    if (visit) window.localStorage.setItem(key, JSON.stringify(visit));
    else window.localStorage.removeItem(key);
  } catch {}
}

export function readProfileActivity(profile: ProjectProfile) {
  const projects = appAtomRegistry.get(environmentProjects.projectsAtom);
  const settings = selectProjectGroupingSettings(getClientSettings());
  const live = appAtomRegistry.get(liveShellEnvironmentIdsAtom);
  const groups = buildSidebarProjectSnapshots({
    projects,
    settings,
    groupScratchProjects: true,
    primaryEnvironmentId: readPrimaryEnvironmentId(),
    resolveEnvironmentLabel: () => null,
  });
  const resolve = createSidebarProjectScopeResolver({
    projects,
    groups,
    settings,
    connectedEnvironmentIds: [...live],
    canClearMissingScope: true,
  });
  const scope = resolve({ kind: "profile", profile });
  const selectedKeys = new Set(scope.projectKeys);
  const partial =
    scope.unavailableProjectKeys.length > 0 ||
    groups.some(
      (group) =>
        selectedKeys.has(group.projectKey) &&
        group.memberProjectRefs.some((ref) => !live.has(ref.environmentId)),
    );
  return profileActivity({
    projectRefs: scope.projectRefs,
    partial,
    threads: appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom),
    delegatedUnderParent: appAtomRegistry.get(environmentThreadShells.delegatedUnderParentAtom),
    localLastVisitedAtById: useUiStateStore.getState().threadLastVisitedAtById,
    now: new Date(Date.now()).toISOString(),
  });
}

export interface ProfileReview extends ReturnType<typeof recapRows> {
  readonly profile: ProjectProfile;
  readonly recap: Recap;
  readonly offered: boolean;
}

function enter(profile: ProjectProfile, publish: (review: ProfileReview | null) => void) {
  const key = prefix + profile.id;
  const returnedAt = Date.now();
  const release = Promise.withResolvers<void>();
  let active = true;
  let owner = false;
  const pending = new AbortController();
  let latest = load(key).latest;
  let offered = false;
  let missing: Visit["departure"] = null;
  const included = new Set<string>();
  let unsubscribe: (() => void) | undefined;

  function current() {
    return useUiStateStore.getState().projectProfiles.find((item) => item.id === profile.id);
  }

  function display() {
    const selected = current();
    if (!active || !selected || !latest) return;
    const activity = readProfileActivity(selected);
    if (missing && [...activity.projectKeys].some((key) => !included.has(key))) {
      // Missing hosts can reconnect independently. Keep earlier results and the original cutoff.
      latest = catchUp(missing, activity, returnedAt, latest);
      for (const key of activity.projectKeys) included.add(key);
      if (!activity.unavailable) missing = null;
      save(key, { departure: null, latest });
      if (!latest) return publish(null);
    }
    publish({ profile: selected, recap: latest, offered, ...recapRows(latest, activity) });
    if (unsubscribe) return;
    const subscriptions = [
      subscribeAtomChanges(environmentThreadShells.quietThreadShellsAtom, display),
      subscribeAtomChanges(environmentThreadShells.delegatedUnderParentAtom, display),
      subscribeAtomChanges(environmentProjects.projectsAtom, display),
      subscribeAtomChanges(liveShellEnvironmentIdsAtom, display),
      subscribeClientSettings(display),
    ];
    unsubscribe = () => subscriptions.forEach((stop) => stop());
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== key || owner) return;
    latest = load(key).latest;
    display();
  }

  function claim() {
    if (!active) return;
    const previous = load(key);
    owner = true;
    latest = previous.latest;
    if (previous.departure && previous.departure.at < returnedAt) {
      const activity = readProfileActivity(profile);
      const recap = catchUp(previous.departure, activity, returnedAt);
      if (activity.unavailable) {
        missing = previous.departure;
        for (const key of activity.projectKeys) included.add(key);
      }
      if (recap) {
        latest = recap;
        offered = true;
      }
    }
    save(key, { departure: null, latest });
    display();
    return release.promise;
  }

  // Only the first window offers the interval. A queued window takes over on departure
  // and, if it was already here, writes the checkpoint when the last window leaves.
  if (navigator.locks) {
    window.addEventListener("storage", onStorage);
    void navigator.locks.request(key, { signal: pending.signal }, claim).catch(() => {
      if (!pending.signal.aborted && !owner) void claim();
    });
    display();
  } else {
    void claim();
  }

  return {
    display,
    close(reason: "leave" | "unmount") {
      active = false;
      unsubscribe?.();
      window.removeEventListener("storage", onStorage);
      const selected = current();
      if (reason === "leave" && selected) {
        // Even a quick switch or pagehide before the lock callback needs a checkpoint.
        const left = departure(readProfileActivity(selected), Date.now());
        save(key, { departure: left, latest: owner ? latest : load(key).latest });
      }
      pending.abort();
      release.resolve();
    },
  };
}

export function watchProfileVisits(publish: (review: ProfileReview | null) => void) {
  let visit: ReturnType<typeof enter> | undefined;
  function arrive() {
    if (visit) return;
    const state = useUiStateStore.getState();
    const profile = state.projectProfiles.find((item) => item.id === state.activeProjectProfileId);
    if (profile) visit = enter(profile, publish);
  }
  function leave() {
    visit?.close("leave");
    visit = undefined;
    publish(null);
  }
  const stop = useUiStateStore.subscribe((state, previous) => {
    if (state.projectProfiles !== previous.projectProfiles) {
      for (const profile of previous.projectProfiles) {
        if (!state.projectProfiles.some((item) => item.id === profile.id))
          save(prefix + profile.id, null);
      }
    }
    if (state.activeProjectProfileId !== previous.activeProjectProfileId) {
      leave();
      arrive();
    } else if (
      state.projectProfiles !== previous.projectProfiles ||
      state.threadLastVisitedAtById !== previous.threadLastVisitedAtById
    )
      visit?.display();
  });
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", arrive);
  arrive();
  return () => {
    stop();
    visit?.close("unmount");
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("pageshow", arrive);
  };
}
