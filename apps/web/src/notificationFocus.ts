import { refreshProjectProfiles } from "./projectProfileStorage";
import { useUiStateStore } from "./uiStateStore";

const FOCUS_KEY = "t3code:notification-focus:v1";

export function readNotificationFocusId(): string | null {
  try {
    return window.localStorage.getItem(FOCUS_KEY);
  } catch {
    return null;
  }
}

export function setNotificationFocus(id: string | null): boolean {
  try {
    if (id === null) window.localStorage.removeItem(FOCUS_KEY);
    else window.localStorage.setItem(FOCUS_KEY, id);
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(FOCUS_KEY));
  return true;
}

export function subscribeNotificationFocus(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === FOCUS_KEY || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(FOCUS_KEY, listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(FOCUS_KEY, listener);
  };
}

export function focusedNotificationProfile() {
  const id = readNotificationFocusId();
  if (id === null) return null;
  // A different window may have edited membership before its storage event reached us.
  const { projectProfiles } = refreshProjectProfiles(useUiStateStore.getState());
  return projectProfiles.find((profile) => profile.id === id) ?? null;
}

export function watchNotificationProfileRemoval(): () => void {
  const reconcile = () => {
    if (readNotificationFocusId() !== null && !focusedNotificationProfile()) {
      setNotificationFocus(null);
    }
  };
  reconcile();
  return useUiStateStore.subscribe((state, previous) => {
    if (state.projectProfiles !== previous.projectProfiles) reconcile();
  });
}
