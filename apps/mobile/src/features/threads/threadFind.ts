import { useAtomValue } from "@effect/atom-react";
import type { ServerConfig } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { parseActiveThreadPath } from "../keyboard/hardwareKeyboardCommands";
import { finishThreadMessageJump } from "./threadMessageJump";

export const THREAD_FIND_BAR_HEIGHT = 64;

interface OpenThreadFind {
  readonly threadKey: string;
  /** Bumped by each open, so the field takes focus again. */
  readonly focusRequestId: number;
  /** The message or plan holding the current match. */
  readonly entryId: string | null;
}

/** Find is open in at most one thread. */
export const threadFindAtom = Atom.make<OpenThreadFind | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:thread-find"),
);

export function openThreadFind(threadKey: string): void {
  const open = appAtomRegistry.get(threadFindAtom);
  appAtomRegistry.set(threadFindAtom, {
    threadKey,
    focusRequestId: (open?.focusRequestId ?? 0) + 1,
    entryId: open?.threadKey === threadKey ? open.entryId : null,
  });
}

export function closeThreadFind(threadKey: string): void {
  if (appAtomRegistry.get(threadFindAtom)?.threadKey !== threadKey) return;
  appAtomRegistry.set(threadFindAtom, null);
  finishThreadMessageJump(threadKey);
}

export function setThreadFindEntry(threadKey: string, entryId: string | null): void {
  const open = appAtomRegistry.get(threadFindAtom);
  if (open?.threadKey !== threadKey || open.entryId === entryId) return;
  appAtomRegistry.set(threadFindAtom, { ...open, entryId });
}

const NO_CONFIG_ATOM = Atom.make<ServerConfig | null>(null);
const supportsThreadFind = (config: ServerConfig | null) => config?.threadFind === true;

/** The thread on screen, when nothing covers it and its server can search it. */
export function useFindableThreadKey(pathname: string): string | null {
  const thread = pathname.split("/")[4] ? null : parseActiveThreadPath(pathname);
  const supported = useAtomValue(
    thread === null ? NO_CONFIG_ATOM : serverEnvironment.configValueAtom(thread.environmentId),
    supportsThreadFind,
  );
  return thread !== null && supported
    ? scopedThreadKey(thread.environmentId, thread.threadId)
    : null;
}
