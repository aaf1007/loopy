import { useAtomValue } from "@effect/atom-react";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  type DelegatedWork,
  type DelegatedWorkInput,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { orchestrationEnvironment } from "./orchestration";
import { environmentPresentations } from "./presentation";
import { environmentSession, sessionHasScope } from "./session";

export interface DelegatedWorkSource {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Only a `ready` environment has answered; no other status may read as "no tasks". */
  readonly status: "ready" | "loading" | "offline" | "forbidden" | "unsupported" | "failed";
  readonly refreshing: boolean;
  readonly work: DelegatedWork | null;
}

const sourcesAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyArray<DelegatedWorkSource> => {
    const input = JSON.parse(key) as DelegatedWorkInput;
    return Array.from(
      get(environmentPresentations.presentationsAtom),
      ([environmentId, { connection, entry, serverConfig }]) => {
        const without = (status: DelegatedWorkSource["status"]): DelegatedWorkSource => ({
          environmentId,
          label: entry.target.label,
          status,
          refreshing: false,
          work: null,
        });
        if (connection.phase === "connecting" || connection.phase === "reconnecting") {
          return without("loading");
        }
        if (connection.phase !== "connected") return without("offline");
        const session = get(environmentSession.sessionStateAtom(environmentId));
        if (session._tag === "Failure") return without("failed");
        if (session._tag === "Initial" || serverConfig === null) return without("loading");
        if (!sessionHasScope(session, AuthOrchestrationReadScope)) return without("forbidden");
        if (serverConfig.environment.capabilities.delegatedWork !== true) {
          return without("unsupported");
        }
        const result = get(orchestrationEnvironment.delegatedWork({ environmentId, input }));
        if (result._tag === "Failure") return without(result.waiting ? "loading" : "failed");
        const work = AsyncResult.getOrElse(result, () => null);
        return {
          ...without(work === null ? "loading" : "ready"),
          refreshing: result.waiting,
          work,
        };
      },
    );
  }).pipe(Atom.withLabel(`web-delegated-work:${key}`)),
);

export function useDelegatedWork(input: DelegatedWorkInput): ReadonlyArray<DelegatedWorkSource> {
  return useAtomValue(sourcesAtom(JSON.stringify(input)));
}

/** Reads the answers on screen again. An environment that has yet to answer is already being read. */
export async function refreshDelegatedWork(
  environmentIds: ReadonlySet<EnvironmentId> | null,
  input: DelegatedWorkInput,
): Promise<void> {
  const answered = appAtomRegistry
    .get(sourcesAtom(JSON.stringify(input)))
    .filter(
      ({ environmentId, status }) =>
        (status === "ready" || status === "failed") &&
        (environmentIds === null || environmentIds.has(environmentId)),
    );
  await Promise.all(
    answered.map(({ environmentId }) => {
      const query = orchestrationEnvironment.delegatedWork({ environmentId, input });
      appAtomRegistry.refresh(query);
      return executeAtomQuery(appAtomRegistry, query, { reportFailure: false });
    }),
  );
}

type ThreadsByEnvironment = ReadonlyArray<readonly [EnvironmentId, ReadonlyArray<ThreadId>]>;

export interface DelegatedWorkTitles {
  /** Only a `ready` answer that lacks a thread shows the thread is gone. */
  readonly status: "loading" | "ready" | "failed";
  readonly titles: Readonly<Record<ThreadId, string>>;
}

function titlesStatus(result: AsyncResult.AsyncResult<unknown, unknown>) {
  if (result.waiting || result._tag === "Initial") return "loading";
  return result._tag === "Success" ? "ready" : "failed";
}

const titlesAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyMap<EnvironmentId, DelegatedWorkTitles> => {
    const threads = JSON.parse(key) as ThreadsByEnvironment;
    return new Map(
      threads.map(([environmentId, threadIds]) => {
        const result = get(
          orchestrationEnvironment.threadTitles({ environmentId, input: { threadIds } }),
        );
        return [
          environmentId,
          {
            status: titlesStatus(result),
            titles: AsyncResult.getOrElse(result, () => ({})),
          },
        ];
      }),
    );
  }).pipe(Atom.withLabel("web-delegated-work:titles")),
);

/** One request per environment for all the threads a list shows. */
export function useDelegatedWorkTitles(threads: ThreadsByEnvironment) {
  return useAtomValue(titlesAtom(JSON.stringify(threads)));
}
