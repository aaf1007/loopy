import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts";
import {
  createContext,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useProject } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useEnvironmentShellStatus } from "~/state/shell";
import type { StudioLibrary } from "./studioLibrary";

type Entry = { project: ScopedProjectRef; library: StudioLibrary };
const Session = createContext<{
  drafts: ReadonlyMap<string, Entry>;
  register: (project: ScopedProjectRef, library: StudioLibrary | null) => void;
} | null>(null);

function DraftLifetime({ project, library }: Entry) {
  const session = use(Session);
  const live = useEnvironmentShellStatus(project.environmentId) === "live";
  const exists = useProject(project) !== null;
  const { isReady, presentationById } = useEnvironments();
  const removed = isReady && !presentationById.has(project.environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only a live shell can confirm project removal, including on another device.
  useEffect(() => {
    if (removed || (live && !exists)) {
      library.dispose();
      session?.register(project, null);
    }
  }, [session, live, exists, project, removed, library]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A background draft can still be waiting for a save.
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (library.pending()) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [library]);
  return null;
}
export function StudioSession({ children }: { children: ReactNode }) {
  const [drafts, setDrafts] = useState(new Map<string, Entry>());
  const register = useStableCallback((project: ScopedProjectRef, library: StudioLibrary | null) => {
    setDrafts((old) => {
      const key = scopedProjectKey(project);
      const current = old.get(key)?.library;
      // Editors and dialogs that mount together each make one; the first to register is kept.
      if (current === (library ?? undefined) || (library && current)) return old;
      const next = new Map(old);
      if (library) next.set(key, { project, library });
      else next.delete(key);
      return next;
    });
  });
  return (
    <Session value={{ drafts, register }}>
      {children}
      {Array.from(drafts, ([key, entry]) => (
        <DraftLifetime key={key} {...entry} />
      ))}
    </Session>
  );
}
export function useStudioSession(project: ScopedProjectRef, create: () => StudioLibrary) {
  const session = use(Session);
  if (!session) throw new Error("Studio session is missing");
  const { register, drafts } = session;
  const [own] = useState(() => drafts.get(scopedProjectKey(project))?.library ?? create());
  const library = drafts.get(scopedProjectKey(project))?.library ?? own;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep this project's library alive across route changes.
  useEffect(() => register(project, library), [register, project, library]);
  const state = useSyncExternalStore(library.subscribe, library.snapshot);
  return { book: library, state };
}
