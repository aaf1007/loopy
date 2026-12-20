import { scopedProjectKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import type { ProjectProfile } from "@t3tools/client-runtime/state/project-profiles";
import {
  canReadUsageProfile,
  selectProfileActivity,
  selectProfileUsage,
  type ProfileTotals,
} from "@t3tools/client-runtime/state/usage-profile";
import type { UsageProviderKind, UsageSummaryInput } from "@t3tools/contracts";
import { formatCount, formatPercent, formatUsd } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale } from "gt-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { createSidebarProjectScopeResolver } from "../../sidebarProjectGrouping";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import type { EnvironmentUsageStatus } from "../../state/usage";
import { Button, InlineButton } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { PROVIDER_PRESENTATION } from "./usageProviders";

export function UsageProfileFilter({
  profiles,
  profileId,
  onChange,
}: {
  readonly profiles: readonly ProjectProfile[];
  readonly profileId: string | undefined;
  readonly onChange: (id: string | undefined) => void;
}) {
  const gt = useGT();
  const label = gt("Profile", { $context: "saved group of projects" });
  const profile = profiles.find(({ id }) => id === profileId);
  if (!profiles.length && !profileId) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0 max-w-full flex-[0_1_15rem]">
        <Select
          value={profileId ?? ""}
          onValueChange={(value) => {
            if (value !== null) onChange(value || undefined);
          }}
        >
          <SelectTrigger aria-label={label} size="sm">
            <SelectValue>
              {profile?.name ?? (profileId ? gt("Unavailable") : gt("All projects"))}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <SelectItem value="">{gt("All projects")}</SelectItem>
            {profileId && !profile && (
              <SelectItem value={profileId} disabled>
                {gt("Unavailable")}
              </SelectItem>
            )}
            {profiles.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {profileId && (
        <Button size="xs" variant="ghost" onClick={() => onChange(undefined)}>
          {gt("All projects")}
        </Button>
      )}
    </div>
  );
}

function UsageFigures({ totals }: { readonly totals: ProfileTotals }) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <span className="flex flex-wrap gap-x-3 tabular-nums">
      <span>{gt("{tokens} tokens", { tokens: formatCount(totals.totalTokens, locale) })}</span>
      <span>
        {totals.records === totals.unpricedRecords
          ? gt("Unpriced")
          : formatUsd(totals.costUsd, locale)}
      </span>
    </span>
  );
}

export function UsageProfileReport({
  profile,
  environments,
  window,
  metric,
  hiddenProviders,
}: {
  readonly profile: ProjectProfile;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly window: UsageSummaryInput;
  readonly metric: "cost" | "tokens";
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const projects = useProjects();
  const groups = useSidebarProjectGroups();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const [modelKey, setModelKey] = useState<string | null>(null);
  const permitted = environments.filter(canReadUsageProfile);
  const connectedEnvironmentIds = permitted.map(({ environmentId }) => environmentId);
  const scope = createSidebarProjectScopeResolver({
    groups,
    projects,
    settings,
    connectedEnvironmentIds,
    canClearMissingScope: false,
  })({ kind: "profile", profile });
  const usage = selectProfileUsage({
    projectRefs: scope.projectRefs,
    environments,
    hiddenProviders,
    modelKey,
  });
  const hostNames = new Map(permitted.map((host) => [host.environmentId, host.label]));
  const memberGroups = new Set(scope.projectKeys);
  const partial =
    usage.incomplete ||
    scope.unavailableProjectKeys.length > 0 ||
    groups.some(
      (group) =>
        memberGroups.has(group.projectKey) &&
        group.memberProjectRefs.some((ref) => !hostNames.has(ref.environmentId)),
    );
  const waiting = usage.pending || environments.some((host) => host.isPending && !host.session);
  const { totals, excluded } = usage;
  const exclusions = [
    [gt("Unattributed"), excluded.unattributed],
    [gt("Unsupported"), excluded.unsupported],
    [gt("Unavailable"), excluded.unavailable],
    [gt("Detail limit reached"), excluded.truncated],
  ] as const;
  const hasExcluded = exclusions.some(([, item]) => item.records > 0);
  const costKnown = totals.records > totals.unpricedRecords;
  const byCost = metric === "cost" && costKnown;
  const models = usage.models.toSorted((left, right) =>
    byCost ? right.costUsd - left.costUsd : right.totalTokens - left.totalTokens,
  );
  if (usage.projectKeys.size === 0) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {waiting
          ? gt("Loading…")
          : gt("No projects available for this profile and environment selection.")}
      </p>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-6 text-sm wrap-anywhere">
      <section className="flex flex-col gap-3" aria-busy={waiting}>
        <div role="status" className="space-y-1 text-xs text-muted-foreground">
          {waiting && <p>{gt("Scanning…")}</p>}
          {usage.failed && <p>{gt("Some usage could not be loaded. Refresh to retry.")}</p>}
          {partial && (
            <p>
              {gt(
                "Coverage is incomplete. Some projects, sources or server details are unavailable.",
              )}
            </p>
          )}
          {!waiting && !usage.failed && !partial && !totals.records && (
            <p>{gt("No attributed usage for these filters.")}</p>
          )}
        </div>
        {totals.records > 0 && (
          <>
            <dl className="flex flex-wrap gap-x-10 gap-y-3">
              <div>
                <dt className="text-xs text-muted-foreground">{gt("Processed tokens")}</dt>
                <dd className="text-2xl font-semibold tabular-nums">
                  {formatCount(totals.totalTokens, locale)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{gt("API estimate")}</dt>
                <dd className="text-2xl font-semibold tabular-nums">
                  {costKnown ? formatUsd(totals.costUsd, locale) : gt("Unpriced")}
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {usage.estimated.records > 0 && (
                <span>
                  {gt("Model rates · {cost}", { cost: formatUsd(usage.estimated.costUsd, locale) })}
                </span>
              )}
              {usage.reported.records > 0 && (
                <span>
                  {gt("Provider reported · {cost}", {
                    cost: formatUsd(usage.reported.costUsd, locale),
                  })}
                </span>
              )}
              {totals.unpricedRecords > 0 && (
                <span>
                  {gt("Unpriced records excluded from cost · {count}", {
                    count: formatCount(totals.unpricedRecords, locale),
                  })}
                </span>
              )}
            </div>
          </>
        )}
        <p className="text-xs text-muted-foreground">
          {gt(
            "Estimates can differ from your bill. Profiles can share projects, so their totals can overlap.",
          )}
        </p>
        {(models.length > 0 || modelKey) && (
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-medium">{gt("Filter models")}</h2>
            {modelKey && (
              <Button size="xs" variant="outline" onClick={() => setModelKey(null)}>
                {gt("All models")}
              </Button>
            )}
          </div>
        )}
        {models.map((model) => {
          const provider = PROVIDER_PRESENTATION[model.provider];
          const amount = byCost ? model.costUsd : model.totalTokens;
          const total = byCost ? totals.costUsd : totals.totalTokens;
          const share =
            total > 0 && (!byCost || model.records > model.unpricedRecords) ? amount / total : null;
          return (
            <div key={model.key} className="flex flex-col gap-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <InlineButton
                  className="max-w-full"
                  aria-pressed={modelKey === model.key}
                  onClick={() => setModelKey(modelKey ? null : model.key)}
                >
                  <span className="min-w-0 text-left wrap-anywhere whitespace-normal">
                    {provider.label} · {model.model}
                  </span>
                </InlineButton>
                <div className="flex flex-wrap gap-x-3 text-xs">
                  <UsageFigures totals={model} />
                  {share !== null && (
                    <span className="text-muted-foreground">{formatPercent(share)}</span>
                  )}
                </div>
              </div>
              {share !== null && (
                <div className="h-1 rounded-full bg-muted" aria-hidden>
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${share * 100}%`, backgroundColor: provider.color }}
                  />
                </div>
              )}
            </div>
          );
        })}
        {usage.byProject.size > 0 && (
          <details>
            <summary className="cursor-pointer font-medium">{gt("Project sources")}</summary>
            <ul className="mt-2 divide-y divide-border text-xs">
              {projects.map((project) => {
                const key = scopedProjectKey({
                  environmentId: project.environmentId,
                  projectId: project.id,
                });
                const item = usage.byProject.get(key);
                return item ? (
                  <li key={key} className="flex flex-wrap justify-between gap-2 py-2">
                    <span>
                      {project.title} · {hostNames.get(project.environmentId)}
                    </span>
                    <UsageFigures totals={item} />
                  </li>
                ) : null;
              })}
            </ul>
          </details>
        )}
        {hasExcluded && (
          <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-xs">
            <h3 className="font-medium">
              {gt("Excluded from this profile on matching environments")}
            </h3>
            {exclusions.map(
              ([label, item]) =>
                item.records > 0 && (
                  <div
                    key={label}
                    className="flex flex-wrap justify-between gap-x-4 text-muted-foreground"
                  >
                    <span>{label}</span>
                    <UsageFigures totals={item} />
                  </div>
                ),
            )}
          </div>
        )}
      </section>

      <ProfileActivity projectKeys={usage.projectKeys} window={window} />
    </div>
  );
}

function ProfileActivity({
  projectKeys,
  window,
}: {
  readonly projectKeys: ReadonlySet<string>;
  readonly window: UsageSummaryInput;
}) {
  const gt = useGT();
  const locale = useLocale();
  const threads = useQuietThreadShells();
  const activity = selectProfileActivity({ threads, projectKeys, window });
  const [expanded, setExpanded] = useState(false);
  const activityLabels = {
    run: gt("Agent runs"),
    child: gt("Child runs"),
    completed: gt("Completed tasks"),
    merged: gt("Merged PRs"),
  };
  const counts = [
    [activityLabels.run, activity.runs, activity.missingDates],
    [activityLabels.child, activity.childRuns, activity.missingDates],
    [activityLabels.completed, activity.completedTasks, activity.missingDates],
    [activityLabels.merged, activity.mergedPullRequests, activity.unresolved],
  ] as const;

  return (
    <section className="space-y-3 border-t pt-4">
      <h2 className="font-medium">{gt("Activity across all models and providers")}</h2>
      <p className="text-xs text-muted-foreground">
        {gt(
          "Only the latest run per loaded conversation is visible. Child runs count as activity. Only completed top-level runs count as finished tasks.",
        )}
      </p>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {counts.map(([label, count, incomplete]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-medium tabular-nums">
              {!activity.hasThreads || (incomplete && !count)
                ? gt("Unavailable")
                : formatCount(count, locale)}
            </dd>
          </div>
        ))}
      </dl>
      {(activity.missingDates || activity.unresolved) && (
        <p className="text-xs text-muted-foreground">
          {gt("Some run dates or PR outcomes are unknown.")}
        </p>
      )}
      {activity.sources.length > 0 && (
        <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary className="cursor-pointer font-medium">{gt("Source conversations")}</summary>
          <ul className="mt-2 max-h-64 divide-y divide-border overflow-y-auto">
            {expanded &&
              activity.sources.map((source) => (
                <li key={source.pullRequest ?? scopedThreadKey(source.ref)}>
                  <Link
                    to="/$environmentId/$threadId"
                    params={source.ref}
                    className="flex flex-wrap items-baseline justify-between gap-x-2 py-2 text-xs hover:underline"
                  >
                    <span>{source.title || gt("Untitled")}</span>
                    <span className="text-muted-foreground">
                      {source.pullRequest ?? activityLabels[source.outcome]}
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </details>
      )}
    </section>
  );
}
