import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type BotSummary,
  type ThreadId,
  type FixLocation,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useState } from "react";
import { useGT } from "gt-react";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { closeBrief } from "./botPanel";
import type { DraftId } from "~/composerDraftStore";

type ReportRef = { id: string; deliveredAt: string };
const targetAtom = Atom.make<
  (ScopedThreadRef & { morning?: true; repair?: true | ReportRef; watch?: true }) | null
>(null).pipe(Atom.withLabel("private-fix:request"));
export function requestFix(target: ScopedThreadRef | null) {
  if (!target) appAtomRegistry.set(targetAtom, null);
  else void closeBrief(() => appAtomRegistry.set(targetAtom, target));
}

export function requestWatch(target: ScopedThreadRef) {
  void closeBrief(() => appAtomRegistry.set(targetAtom, { ...target, watch: true }));
}

export function requestRepair(target: ScopedThreadRef, report?: ReportRef) {
  void closeBrief(() => appAtomRegistry.set(targetAtom, { ...target, repair: report ?? true }));
}

export function requestMorning(target: ScopedThreadRef) {
  void closeBrief(() => appAtomRegistry.set(targetAtom, { ...target, morning: true }));
}
export function useCanFix(environmentId: EnvironmentId) {
  const host = useEnvironment(environmentId);
  const allowed = useAtomValue(serverEnvironment.privateFixAction.permissionAtom(environmentId));
  return !!(
    allowed &&
    host?.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.privateFixes
  );
}

export function usePrivateFix({
  environmentId,
  threadId,
  projectId,
  draftId,
  home,
  enabled,
  offline,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  projectId: ProjectId | null;
  draftId: DraftId | null;
  home: BotSummary | null;
  enabled: boolean;
  offline: boolean;
}) {
  const target = useAtomValue(targetAtom);
  const allowed = useCanFix(environmentId);
  const available = !!(allowed && enabled && threadId && (home?.enabled || projectId));
  const input: FixLocation | null = home
    ? { kind: "home", id: home.id }
    : draftId
      ? { kind: "draft", draftId }
      : threadId
        ? { kind: "thread", threadId }
        : null;
  const query = useEnvironmentQuery(
    available && input ? serverEnvironment.privateFixFeed({ environmentId, input }) : null,
  );
  const ready = available && query.isSuccess;
  const results = ready ? (query.data?.results ?? []) : [];
  // Remember only that a result was showing. A lost feed must drop all evidence and actions.
  const [seenIn, setSeenIn] = useState<string | null>(null);
  const key = threadId && `${environmentId}:${threadId}`;
  const unavailable = enabled && !!key && seenIn === key && (offline || !!query.error);
  const next = results.length || unavailable ? key : null;
  if (next !== seenIn) setSeenIn(next);
  const active = target?.environmentId === environmentId && target.threadId === threadId;
  const requested = available && active && !target.repair && !target.watch;
  return {
    available,
    ready,
    requested,
    watchRequested: active && target.watch === true,
    repairRequested: active && !!target.repair,
    repairReport: active && typeof target.repair === "object" ? target.repair : null,
    morning: requested && target?.morning === true,
    results,
    visible: requested || results.length > 0 || unavailable,
    unavailable,
    refresh: query.refresh,
    failed: !!query.error,
  };
}

export function useFixAction(environmentId: EnvironmentId) {
  const gt = useGT();
  const action = useAtomCommand(serverEnvironment.privateFixAction, { reportFailure: false });
  return async (input: import("@t3tools/contracts").FixAction) => {
    const result = await action({ environmentId, input });
    if (result._tag === "Success") return null;
    const error = squashAtomCommandFailure(result);
    if (typeof error === "object" && error && "code" in error && error.code === "offline")
      return gt("Chromium is unavailable on this host. No checkout can be verified.");
    return input.action === "propose"
      ? gt(
          "Use a clean copy of the checkout fixture on main with Replay enabled. Check the project and bot access.",
        )
      : gt("This request changed or is no longer available. Review the current result.");
  };
}
