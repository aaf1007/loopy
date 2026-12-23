import {
  type DelegatedTaskRating,
  DelegatedTaskRole,
  type DelegatedWorkInput,
  type DelegatedWorkTask,
  type EnvironmentId,
  type ProviderDriverKind,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface DelegatedWorkItem extends DelegatedWorkTask {
  readonly environmentId: EnvironmentId;
}

/** A task with no recorded role. It is not the same as a task the agent called general. */
const UNSPECIFIED_KIND = "unspecified";
export type DelegatedWorkKind = DelegatedTaskRole | typeof UNSPECIFIED_KIND;
export const DELEGATED_WORK_KINDS: ReadonlyArray<DelegatedWorkKind> = [
  ...DelegatedTaskRole.literals,
  UNSPECIFIED_KIND,
];

export type TaskChecks = "passing" | "failing" | "pending" | "unknown";
export type TaskRating = DelegatedTaskRating | "unrated";

export interface DelegatedWorkGroup {
  readonly key: string;
  readonly driver: ProviderDriverKind;
  /** Models the provider reported. Empty when it reported none, more than one when a task switched. */
  readonly executedModels: ReadonlyArray<string>;
  /** What was asked for, kept apart from what ran. Only set when no model was reported. */
  readonly requestedModel: string | null;
  readonly projectKey: string | null;
  readonly items: ReadonlyArray<DelegatedWorkItem>;
  readonly outcomes: Readonly<Record<DelegatedWorkTask["status"], number>>;
  readonly checks: Readonly<Record<TaskChecks, number>>;
  readonly ratings: Readonly<Record<TaskRating, number>>;
  /** Medians over completed tasks only: a cancelled task's short run says nothing about speed. */
  readonly elapsedMs: { readonly median: number; readonly known: number } | null;
  readonly tokens: { readonly median: number; readonly known: number } | null;
}

export const kindOf = (task: DelegatedWorkTask): DelegatedWorkKind => task.role ?? UNSPECIFIED_KIND;

export const projectKeyOf = (item: Pick<DelegatedWorkItem, "environmentId" | "projectId">) =>
  JSON.stringify([item.environmentId, item.projectId]);

/** One failing pull request makes the task's checks failing, whatever the others say. */
function taskChecks({ pullRequests }: DelegatedWorkTask): TaskChecks {
  const states = new Set(pullRequests.map((pullRequest) => pullRequest.checksState));
  return (
    (["failing", "pending", "passing"] as const).find((state) => states.has(state)) ?? "unknown"
  );
}

export function taskElapsedMs({ startedAt, completedAt }: DelegatedWorkTask): number | null {
  if (completedAt === null) return null;
  const elapsed = Date.parse(completedAt) - Date.parse(startedAt);
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
}

/** The instants a Usage period covers. Its last day counts in full. */
export function delegatedWorkInput(window: UsageSummaryInput): DelegatedWorkInput {
  if (window.sinceTime !== undefined && window.untilTime !== undefined) {
    return { since: window.sinceTime, until: window.untilTime };
  }
  const startOf = (day: string, offset: number) => {
    const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
    return DateTime.formatIso(
      DateTime.toUtc(
        DateTime.makeZonedUnsafe(
          // Calendar arithmetic, so a day with a clock change keeps its real length.
          new Date(Date.UTC(year, month - 1, date + offset)),
          { timeZone: window.timeZone, adjustForTimeZone: true },
        ),
      ),
    );
  };
  return { since: startOf(window.sinceDay, 0), until: startOf(window.untilDay, 1) };
}

function median(values: ReadonlyArray<number | null>) {
  const known = values.filter((value) => value !== null).toSorted((left, right) => left - right);
  if (known.length === 0) return null;
  const middle = known.length >> 1;
  return {
    median: known.length % 2 === 1 ? known[middle]! : (known[middle - 1]! + known[middle]!) / 2,
    known: known.length,
  };
}

function modelGroup(item: DelegatedWorkItem, projectKey: string | null) {
  const executedModels = item.executedModels.toSorted();
  const requestedModel = executedModels.length === 0 ? item.requestedModel : null;
  return {
    key: JSON.stringify([item.driver, executedModels, requestedModel, projectKey]),
    driver: item.driver,
    executedModels,
    requestedModel,
    projectKey,
  };
}

/** Counts every item once on each axis, so each axis adds up to the group's size. */
export function groupDelegatedWork(
  items: ReadonlyArray<DelegatedWorkItem>,
  { byProject }: { readonly byProject: boolean },
): ReadonlyArray<{
  readonly kind: DelegatedWorkKind;
  readonly count: number;
  readonly groups: ReadonlyArray<DelegatedWorkGroup>;
}> {
  return DELEGATED_WORK_KINDS.flatMap((kind) => {
    const ofKind = items.filter((item) => kindOf(item) === kind);
    if (ofKind.length === 0) return [];
    const groups = new Map<
      string,
      ReturnType<typeof modelGroup> & { items: DelegatedWorkItem[] }
    >();
    for (const item of ofKind) {
      const group = modelGroup(item, byProject ? projectKeyOf(item) : null);
      const known = groups.get(group.key);
      if (known === undefined) groups.set(group.key, { ...group, items: [item] });
      else known.items.push(item);
    }
    return [
      {
        kind,
        count: ofKind.length,
        groups: [...groups.values()]
          .map((group): DelegatedWorkGroup => {
            const outcomes = {
              completed: 0,
              failed: 0,
              cancelled: 0,
              interrupted: 0,
              unfinished: 0,
            };
            const checks = { passing: 0, failing: 0, pending: 0, unknown: 0 };
            const ratings = { accepted: 0, reworked: 0, rejected: 0, unrated: 0 };
            for (const item of group.items) {
              outcomes[item.status]++;
              checks[taskChecks(item)]++;
              ratings[item.feedback?.rating ?? "unrated"]++;
            }
            const completed = group.items.filter((item) => item.status === "completed");
            return {
              ...group,
              outcomes,
              checks,
              ratings,
              elapsedMs: median(completed.map(taskElapsedMs)),
              tokens: median(
                completed.map(({ usage }) =>
                  usage?.complete === true ? usage.inputTokens + usage.outputTokens : null,
                ),
              ),
            };
          })
          .toSorted(
            (left, right) =>
              right.items.length - left.items.length || left.key.localeCompare(right.key),
          ),
      },
    ];
  });
}
