import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import {
  createProjectActivitySelector,
  type ProjectActivitySelector,
} from "./projectActivity.logic";

/** Read once in the switcher and share the selector across every profile. */
export function useProjectActivitySelector(): ProjectActivitySelector {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const wakeClock = useSnoozeWakeClock(threads);
  return createProjectActivitySelector({
    threads,
    delegatedUnderParent,
    localLastVisitedAtById,
    now: new Date(wakeClock).toISOString(),
  });
}
