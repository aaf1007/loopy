import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts";

import { readThreadShell } from "../../state/entities";

export interface WorkSearch {
  /** A project the page shows, with every copy of it on other machines. */
  readonly env?: string | undefined;
  readonly project?: string | undefined;
  readonly view?: "board" | undefined;
}

const bounded = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : undefined;

// Every key is an own key, even when undefined: the router lays these over the parent route's
// unvalidated search, where a key left out would keep its raw value.
export const workSearchFromUrl = (raw: Record<string, unknown>): WorkSearch => ({
  env: bounded(raw.env),
  project: bounded(raw.project),
  view: raw.view === "board" ? "board" : undefined,
});

/** The Work page for the project a thread is in, or the page's default with no thread. */
export function workSearchForThread(threadRef: ScopedThreadRef | null): WorkSearch {
  const thread = threadRef === null ? null : readThreadShell(threadRef);
  return thread === null ? {} : { env: thread.environmentId, project: thread.projectId };
}

/** The group holding the project the address names, else the first one. */
export function resolveWorkProjectGroup<
  T extends { readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef> },
>(groups: ReadonlyArray<T>, search: WorkSearch): T | null {
  const named = groups.find((group) =>
    group.memberProjectRefs.some(
      (ref) => ref.environmentId === search.env && ref.projectId === search.project,
    ),
  );
  return named ?? groups[0] ?? null;
}
