import { useAtomValue } from "@effect/atom-react";
import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  type SessionGrantInput,
  USAGE_CONTRACT_VERSION,
  type EnvironmentId,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import {
  projectUsageSummaryInput,
  refreshUsage,
  usageSummaryInput,
} from "@t3tools/client-runtime/state/usage";
import { resolveUsageAccess } from "@t3tools/client-runtime/state/usage-access";
import { selectUsageByProject } from "@t3tools/client-runtime/state/usage-by-project";
import { mergeUsage, type EnvironmentUsage, type MergedUsage } from "@t3tools/shared/usageMerge";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, useMessages } from "gt-react-native";
import { useCallback, useMemo } from "react";

import { keepMarked } from "../i18n/messages";
import { appAtomRegistry } from "./atom-registry";
import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope } from "./session";

export interface EnvironmentUsageStatus {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** Set only on answers that name projects. */
  readonly session?: SessionGrantInput | undefined;
  readonly isPending: boolean;
  readonly isConnected: boolean;
  readonly canReadDiagnostics: boolean;
  readonly error: string | null;
  readonly summary: UsageSummary | null;
}

const usageByWindowAtom = Atom.family((windowKey: string) =>
  Atom.make((get): readonly EnvironmentUsageStatus[] => {
    const input = JSON.parse(windowKey) as UsageSummaryInput;
    const presentations = get(environmentPresentations.presentationsAtom);

    const statuses: EnvironmentUsageStatus[] = [];
    for (const [environmentId, presentation] of presentations) {
      const isConnected = presentation.connection.phase === "connected";
      const sessionResult = get(environmentSession.sessionStateAtom(environmentId));
      const session = AsyncResult.getOrElse(sessionResult, () => null);
      const access = resolveUsageAccess(
        {
          connectionPhase: presentation.connection.phase,
          session,
          hasSessionError: sessionResult._tag === "Failure",
        },
        keepMarked,
      );
      const modelFilter = access.canReadDiagnostics
        ? get(serverEnvironment.usageModelFilterAtom(environmentId))
        : undefined;
      const queryInput = input.includeProjectUsage
        ? projectUsageSummaryInput({ input, modelFilter, session })
        : usageSummaryInput(input, modelFilter);
      if (
        !access.canReadDiagnostics ||
        !queryInput ||
        (input.includeProjectUsage && (!isConnected || !queryInput.includeProjectUsage))
      ) {
        statuses.push({
          environmentId,
          label: presentation.entry.target.label,
          isConnected,
          ...access,
          summary: null,
        });
        continue;
      }
      const result = get(
        serverEnvironment.usageSummary({
          environmentId,
          input: queryInput,
        }),
      );
      const summary = AsyncResult.getOrElse(result, () => null);
      statuses.push({
        environmentId,
        label: presentation.entry.target.label,
        session: input.includeProjectUsage ? (session ?? undefined) : undefined,
        isPending: result.waiting,
        isConnected,
        canReadDiagnostics: true,
        error: result._tag === "Failure" ? msg("This environment could not report usage.") : null,
        summary,
      });
    }
    return statuses;
  }).pipe(Atom.withLabel(`mobile-usage:window:${windowKey}`)),
);

/** Every environment usage can come from, without asking any of them for usage. */
const usageEnvironmentsAtom = Atom.make((get): readonly EnvironmentUsageStatus[] =>
  [...get(environmentPresentations.presentationsAtom)].map(([environmentId, presentation]) => ({
    environmentId,
    label: presentation.entry.target.label,
    isPending: true,
    isConnected: presentation.connection.phase === "connected",
    canReadDiagnostics: false,
    error: null,
    summary: null,
  })),
).pipe(Atom.withLabel("mobile-usage:environments"));

export interface UsageView {
  readonly merged: MergedUsage;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];

  readonly isPending: boolean;

  readonly isPartial: boolean;
  readonly refresh: (input?: UsageSummaryInput) => Promise<void>;
}

function useUsageEnvironments(
  input: UsageSummaryInput,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null,
  load: boolean,
) {
  const windowKey = useMemo(
    () =>
      JSON.stringify({
        includeProjectUsage: input.includeProjectUsage,
        sinceDay: input.sinceDay,
        untilDay: input.untilDay,
        timeZone: input.timeZone,
        resolution: input.resolution,
        sinceTime: input.sinceTime,
        untilTime: input.untilTime,
      }),
    [
      input.includeProjectUsage,
      input.sinceDay,
      input.untilDay,
      input.timeZone,
      input.resolution,
      input.sinceTime,
      input.untilTime,
    ],
  );
  const messages = useMessages();
  const markedEnvironments = useAtomValue(
    load ? usageByWindowAtom(windowKey) : usageEnvironmentsAtom,
  );
  const environments = useMemo(
    () =>
      markedEnvironments.map((environment) =>
        environment.error === null
          ? environment
          : { ...environment, error: messages(environment.error) },
      ),
    [markedEnvironments, messages],
  );
  const selectedEnvironments = useMemo(
    () =>
      selectedEnvironmentIds === null
        ? environments
        : environments.filter(({ environmentId }) => selectedEnvironmentIds.has(environmentId)),
    [environments, selectedEnvironmentIds],
  );

  const refresh = useCallback(
    (nextInput?: UsageSummaryInput) =>
      refreshUsage({
        registry: appAtomRegistry,
        server: serverEnvironment,
        presentations: environmentPresentations,

        environmentIds: selectedEnvironments
          .filter(
            (environment) =>
              environment.canReadDiagnostics &&
              readEnvironmentScope(environment.environmentId, AuthDiagnosticsReadScope) &&
              (!input.includeProjectUsage ||
                (environment.isConnected &&
                  readEnvironmentScope(environment.environmentId, AuthOrchestrationReadScope))),
          )
          .map(({ environmentId }) => environmentId),
        input: {
          ...(nextInput ?? (JSON.parse(windowKey) as UsageSummaryInput)),
          ...(input.includeProjectUsage ? { includeProjectUsage: true } : {}),
        },
      }),
    [input.includeProjectUsage, selectedEnvironments, windowKey],
  );

  return { environments, selectedEnvironments, refresh };
}

/** How usage splits between projects. It asks only environments that let this device list them. */
export function useProjectUsage(
  input: UsageSummaryInput,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null,
  load: boolean,
) {
  const { selectedEnvironments, refresh } = useUsageEnvironments(
    { ...input, includeProjectUsage: true },
    selectedEnvironmentIds,
    load,
  );
  const usage = useMemo(() => selectUsageByProject(selectedEnvironments), [selectedEnvironments]);
  return { usage, refresh };
}

export type ProjectUsage = ReturnType<typeof useProjectUsage>["usage"];

export function useUsage(
  input: UsageSummaryInput,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null = null,
  /** Off, it lists the environments without loading their usage. */
  load = true,
): UsageView {
  const { environments, selectedEnvironments, refresh } = useUsageEnvironments(
    input,
    selectedEnvironmentIds,
    load,
  );

  const merged = useMemo(() => {
    const answered: EnvironmentUsage[] = selectedEnvironments.flatMap((environment) =>
      environment.summary === null
        ? []
        : [
            {
              environmentId: environment.environmentId,
              label: environment.label,
              summary: environment.summary,
            },
          ],
    );
    return mergeUsage(answered, USAGE_CONTRACT_VERSION);
  }, [selectedEnvironments]);

  const answeredCount = selectedEnvironments.filter(
    (environment) => environment.summary !== null,
  ).length;
  const stillReporting = selectedEnvironments.filter(
    (environment) => environment.summary === null && environment.error === null,
  ).length;

  return {
    merged,
    environments,
    selectedEnvironments,
    isPending: answeredCount === 0 && stillReporting > 0,
    isPartial: answeredCount > 0 && stillReporting > 0,
    refresh,
  };
}
