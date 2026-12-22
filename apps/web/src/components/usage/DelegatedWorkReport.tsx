import { DELEGATED_TASK_ROLE_LABELS } from "@t3tools/client-runtime/state/subagent-display";
import {
  DELEGATED_WORK_MAX_TASKS,
  type DelegatedWorkInput,
  type EnvironmentId,
  PROVIDER_DISPLAY_NAMES,
  type UsageProviderKind,
} from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { formatCount } from "@t3tools/shared/usageFormat";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { type DelegatedWorkSource, useDelegatedWork } from "../../state/delegatedWork";
import { useProjects } from "../../state/entities";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  DELEGATED_WORK_KINDS,
  type DelegatedWorkGroup,
  type DelegatedWorkKind,
  groupDelegatedWork,
  kindOf,
  projectKeyOf,
} from "./delegatedWork.logic";
import { DelegatedWorkTasks } from "./DelegatedWorkTasks";
import { PROVIDER_PRESENTATION } from "./usageProviders";

/** Below this many completed tasks, one unusual task moves every figure. */
const FEW_SAMPLES = 5;

const KIND_LABELS: Record<DelegatedWorkKind, string> = {
  ...DELEGATED_TASK_ROLE_LABELS,
  unspecified: msg("Not specified", { $context: "kind of delegated task" }),
};

export function DelegatedWorkReport({
  selectedEnvironmentIds,
  hiddenProviders,
  input,
}: {
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly input: DelegatedWorkInput;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const projects = useProjects();
  const [kind, setKind] = useState<DelegatedWorkKind | null>(null);
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const [byProject, setByProject] = useState(false);
  const sources = useDelegatedWork(input).filter(
    ({ environmentId }) =>
      selectedEnvironmentIds === null || selectedEnvironmentIds.has(environmentId),
  );
  const hiddenDrivers = new Set<string>(
    [...hiddenProviders].map((provider) => PROVIDER_PRESENTATION[provider].driverKind),
  );
  const all = sources.flatMap(({ environmentId, work }) =>
    (work?.tasks ?? []).flatMap((task) =>
      hiddenDrivers.has(task.driver) ? [] : [{ ...task, environmentId }],
    ),
  );
  const projectNames = new Map(
    projects.map((project) => {
      const source = sources.find(({ environmentId }) => environmentId === project.environmentId);
      return [
        projectKeyOf({ environmentId: project.environmentId, projectId: project.id }),
        sources.length > 1 && source ? `${project.title} · ${source.label}` : project.title,
      ];
    }),
  );
  const projectName = (key: string) => projectNames.get(key) ?? gt("Unknown project");
  // A filter whose tasks left the period stays listed, so it can be seen and cleared.
  const kinds = new Set([...all.map(kindOf), ...(kind === null ? [] : [kind])]);
  const projectKeys = new Set([
    ...all.map(projectKeyOf),
    ...(projectKey === null ? [] : [projectKey]),
  ]);
  const shown = all.filter(
    (item) =>
      (kind === null || kindOf(item) === kind) &&
      (projectKey === null || projectKeyOf(item) === projectKey),
  );
  const answered = sources.some(({ status }) => status === "ready");

  return (
    <div className="@container flex min-w-0 flex-col gap-6 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={kind ?? ""}
          onValueChange={(value) =>
            setKind(DELEGATED_WORK_KINDS.find((candidate) => candidate === value) ?? null)
          }
        >
          <SelectTrigger aria-label={gt("Kind of task")} size="sm" className="w-auto">
            <SelectValue>{kind === null ? gt("All kinds") : m(KIND_LABELS[kind])}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <SelectItem value="">{gt("All kinds")}</SelectItem>
            {DELEGATED_WORK_KINDS.filter((value) => kinds.has(value)).map((value) => (
              <SelectItem key={value} value={value}>
                {m(KIND_LABELS[value])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Select value={projectKey ?? ""} onValueChange={(value) => setProjectKey(value || null)}>
          <SelectTrigger aria-label={gt("Project")} size="sm" className="w-auto max-w-full">
            <SelectValue>
              {projectKey === null ? gt("All projects") : projectName(projectKey)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <SelectItem value="">{gt("All projects")}</SelectItem>
            {[...projectKeys].map((key) => (
              <SelectItem key={key} value={key}>
                {projectName(key)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox checked={byProject} onCheckedChange={setByProject} />
          {gt("Split by project")}
        </label>
      </div>
      <div role="status" className="space-y-1 text-xs text-muted-foreground empty:hidden">
        {sources.map((source) => (
          <SourceNotes key={source.environmentId} source={source} />
        ))}
        {answered && shown.length === 0 && (
          <p>
            {all.length === 0
              ? gt("No delegated tasks in this period.")
              : gt("No delegated tasks match these filters.")}
          </p>
        )}
      </div>
      {groupDelegatedWork(shown, { byProject }).map((section) => (
        <section key={section.kind} className="flex flex-col">
          <h2 className="flex items-baseline gap-2 border-b pb-2 font-medium">
            {m(KIND_LABELS[section.kind])}
            <span className="text-xs font-normal text-muted-foreground tabular-nums">
              {gt("{count, plural, one {{count} task} other {{count} tasks}}", {
                count: section.count,
              })}
            </span>
          </h2>
          <ul className="divide-y divide-border">
            {section.groups.map((group) => (
              <li key={group.key} className="py-3">
                <DelegatedWorkGroupRow
                  group={group}
                  project={group.projectKey === null ? null : projectName(group.projectKey)}
                  sources={sources}
                  input={input}
                  locale={locale}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {shown.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {gt(
            "Each request to another agent counts once, follow-ups included. The parent thread's own work is left out. A completed task ran to its end, which does not mean its work was right.",
          )}
        </p>
      )}
    </div>
  );
}

function SourceNotes({ source }: { readonly source: DelegatedWorkSource }) {
  const gt = useGT();
  const environment = source.label;
  switch (source.status) {
    case "loading":
      return <p>{gt("{environment}: loading…", { environment })}</p>;
    case "offline":
      return <p>{gt("{environment}: not connected.", { environment })}</p>;
    case "forbidden":
      return <p>{gt("{environment}: this connection cannot read threads.", { environment })}</p>;
    case "unsupported":
      return (
        <p>{gt("{environment}: update its server to see delegated tasks.", { environment })}</p>
      );
    case "failed":
      return (
        <p>
          {gt("{environment}: could not read delegated tasks. Refresh to retry.", { environment })}
        </p>
      );
    case "ready":
      return (
        <>
          {source.refreshing && <p>{gt("{environment}: loading…", { environment })}</p>}
          {source.work?.truncated && (
            <p>
              {gt("{environment}: only the newest {count} tasks of this period are counted.", {
                environment,
                count: DELEGATED_WORK_MAX_TASKS,
              })}
            </p>
          )}
        </>
      );
  }
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

function DelegatedWorkGroupRow({
  group,
  project,
  sources,
  input,
  locale,
}: {
  readonly group: DelegatedWorkGroup;
  readonly project: string | null;
  readonly sources: ReadonlyArray<DelegatedWorkSource>;
  readonly input: DelegatedWorkInput;
  readonly locale: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { outcomes, checks, ratings, elapsedMs, tokens } = group;
  const model =
    group.executedModels.length > 1
      ? gt("Several models: {models}", { models: group.executedModels.join(", ") })
      : (group.executedModels[0] ??
        (group.requestedModel === null
          ? gt("Model not reported")
          : gt("Asked for {model}, model used not reported", { model: group.requestedModel })));
  // Zeros are left out, so a gap is never read as a result.
  const counts = (entries: ReadonlyArray<readonly [number, string]>) =>
    entries
      .filter(([count]) => count > 0)
      .map(([, label]) => label)
      .join(" · ");
  const known = (count: number) =>
    gt("known for {known} of {count} completed", { known: count, count: outcomes.completed });

  return (
    <Collapsible>
      <CollapsibleTrigger className="flex w-full min-w-0 items-start gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-panel-open:[&_svg]:rotate-90">
        <ChevronRightIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="font-medium">
            {PROVIDER_DISPLAY_NAMES[group.driver] ?? group.driver} · {model}
          </span>
          {project !== null && <span>{project}</span>}
          <span className="text-xs text-muted-foreground tabular-nums">
            {gt("{count, plural, one {{count} task} other {{count} tasks}}", {
              count: group.items.length,
            })}
            {outcomes.completed < FEW_SAMPLES && ` · ${gt("Limited evidence")}`}
          </span>
        </span>
      </CollapsibleTrigger>
      <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-2 ps-6 text-xs @2xl:grid-cols-5">
        <Fact label={gt("Outcome")}>
          {counts([
            [outcomes.completed, gt("{count} completed", { count: outcomes.completed })],
            [outcomes.failed, gt("{count} failed", { count: outcomes.failed })],
            [outcomes.cancelled, gt("{count} cancelled", { count: outcomes.cancelled })],
            [outcomes.interrupted, gt("{count} interrupted", { count: outcomes.interrupted })],
            [outcomes.unfinished, gt("{count} unfinished", { count: outcomes.unfinished })],
          ])}
        </Fact>
        <Fact label={gt("Linked PR checks")}>
          {counts([
            [checks.passing, gt("{count} passing", { count: checks.passing })],
            [checks.failing, gt("{count} failing", { count: checks.failing })],
            [checks.pending, gt("{count} pending", { count: checks.pending })],
            [checks.unknown, gt("{count} not recorded", { count: checks.unknown })],
          ])}
        </Fact>
        <Fact label={gt("Your ratings")}>
          {counts([
            [ratings.accepted, gt("{count} accepted", { count: ratings.accepted })],
            [ratings.reworked, gt("{count} reworked", { count: ratings.reworked })],
            [ratings.rejected, gt("{count} rejected", { count: ratings.rejected })],
            [ratings.unrated, gt("{count} not rated", { count: ratings.unrated })],
          ])}
        </Fact>
        <Fact label={gt("Median time")}>
          {elapsedMs === null ? (
            gt("Not recorded")
          ) : (
            <>
              {formatDuration(elapsedMs.median, m)}
              <span className="block text-muted-foreground">{known(elapsedMs.known)}</span>
            </>
          )}
        </Fact>
        <Fact label={gt("Median tokens")}>
          {tokens === null ? (
            gt("Not recorded")
          ) : (
            <>
              {formatCount(Math.round(tokens.median), locale)}
              <span className="block text-muted-foreground">{known(tokens.known)}</span>
            </>
          )}
        </Fact>
      </dl>
      <CollapsiblePanel>
        <DelegatedWorkTasks items={group.items} sources={sources} input={input} />
      </CollapsiblePanel>
    </Collapsible>
  );
}
