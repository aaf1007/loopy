import type {
  ProjectProfileAppearance,
  ProjectProfileState,
} from "@t3tools/client-runtime/state/project-profiles";
import { SidebarOtter, SidebarScene } from "@t3tools/contracts/settings";
import { useSyncExternalStore } from "react";

import { useUiStateStore } from "./uiStateStore";

export function activeProfile(state: ProjectProfileState) {
  return state.projectProfiles.find((profile) => profile.id === state.activeProjectProfileId);
}

const inherited: ProjectProfileAppearance = {};
let preview: ProjectProfileAppearance | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

useUiStateStore.subscribe((state, previous) => {
  if (state.activeProjectProfileId !== previous.activeProjectProfileId) {
    preview = null;
    notify();
  } else if (
    state.projectProfiles !== previous.projectProfiles &&
    activeProfile(state)?.appearance !== activeProfile(previous)?.appearance
  ) {
    notify();
  }
});

export function previewProfileAppearance(appearance: ProjectProfileAppearance | null) {
  if (preview === appearance) return;
  preview = appearance;
  notify();
}

export function getProfileAppearance(): ProjectProfileAppearance {
  return preview ?? activeProfile(useUiStateStore.getState())?.appearance ?? inherited;
}

export function subscribeProfileAppearance(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useProfileAppearance() {
  return useSyncExternalStore(subscribeProfileAppearance, getProfileAppearance, () => inherited);
}

export function useProfileOtter(fallback: SidebarOtter): SidebarOtter {
  const { sidebarOtter } = useProfileAppearance();
  return SidebarOtter.literals.find((value) => value === sidebarOtter) ?? fallback;
}

export function useProfileScene(fallback: SidebarScene): SidebarScene {
  const { sidebarScene } = useProfileAppearance();
  return SidebarScene.literals.find((value) => value === sidebarScene) ?? fallback;
}
