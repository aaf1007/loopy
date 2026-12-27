import { scopedProjectKey } from "@t3tools/client-runtime/environment";
import type { ProjectUsageTotals } from "@t3tools/client-runtime/state/usage-by-project";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { useProjects } from "../../state/entities";
import type { EnvironmentUsageStatus, ProjectUsage } from "../../state/usage";
import { SettingsSection } from "../settings/components/SettingsSection";
import type { UsageChartMetric } from "./usageChartData";
import { UsageBreakdownRow } from "./UsageBreakdownRow";

const COLLAPSED_PROJECTS = 10;

export function UsageProjectsSection(props: {
  readonly usage: ProjectUsage;
  readonly metric: UsageChartMetric;
  readonly columns: 1 | 2;
  /** The environments being counted; their names tell apart copies of one project. */
  readonly environments: readonly Pick<EnvironmentUsageStatus, "environmentId" | "label">[];
}) {
  const { usage, metric, columns, environments } = props;
  const gt = useGT();
  const locale = useLocale();
  const [showAll, setShowAll] = useState(false);
  const titles = new Map(
    useProjects().map((project) => [
      scopedProjectKey({ environmentId: project.environmentId, projectId: project.id }),
      project.title,
    ]),
  );
  const environmentLabels = new Map(
    environments.map(({ environmentId, label }) => [environmentId, label]),
  );
  // Hermes lacks toSorted.
  const ordered = [...usage.projects].sort((a, b) =>
    metric === "cost"
      ? b.costUsd - a.costUsd || b.totalTokens - a.totalTokens
      : b.totalTokens - a.totalTokens || b.costUsd - a.costUsd,
  );
  const visible = showAll ? ordered : ordered.slice(0, COLLAPSED_PROJECTS);
  const excluded = [
    { label: gt("Unattributed"), totals: usage.excluded.unattributed },
    { label: gt("Unsupported"), totals: usage.excluded.unsupported },
    { label: gt("Unavailable"), totals: usage.excluded.unavailable },
    { label: gt("Detail limit reached"), totals: usage.excluded.truncated },
  ].filter(({ totals }) => totals.records > 0);
  const figures = (totals: ProjectUsageTotals) => {
    const cost =
      totals.records === totals.unpricedRecords
        ? gt("Unpriced")
        : formatUsd(totals.costUsd, locale);
    const tokens = formatTokens(totals.totalTokens);
    return metric === "cost"
      ? { value: cost, detail: gt("{tokens} tokens", { tokens }) }
      : { value: tokens, detail: cost };
  };
  const notes = [
    usage.pending ? gt("Scanning…") : null,
    usage.failed ? gt("Some usage could not be loaded. Refresh to retry.") : null,
    usage.incomplete
      ? gt("Coverage is incomplete. Some projects, sources or server details are unavailable.")
      : null,
    !usage.pending && !usage.failed && !usage.incomplete && ordered.length === 0
      ? gt("No attributed usage for these filters.")
      : null,
  ].filter((note) => note !== null);

  return (
    <>
      {notes.length > 0 ? (
        <View className="gap-1 px-2" accessibilityLiveRegion="polite">
          {notes.map((note) => (
            <Text key={note} className="text-sm text-foreground-muted">
              {note}
            </Text>
          ))}
        </View>
      ) : null}
      {ordered.length > 0 ? (
        <SettingsSection title={gt("By project")}>
          <View className="flex-row flex-wrap">
            {visible.map(({ ref, ...totals }, index) => {
              const { value, detail } = figures(totals);
              return (
                <UsageBreakdownRow
                  key={scopedProjectKey(ref)}
                  index={index}
                  columns={columns}
                  title={titles.get(scopedProjectKey(ref)) ?? gt("Unavailable project")}
                  detail={[
                    environments.length > 1 ? environmentLabels.get(ref.environmentId) : undefined,
                    detail,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={value}
                />
              );
            })}
          </View>
          {ordered.length > COLLAPSED_PROJECTS ? (
            <ListRow
              icon={showAll ? "chevron.up" : "chevron.down"}
              label={
                showAll
                  ? gt("Show fewer")
                  : gt("Show {count} more", { count: ordered.length - COLLAPSED_PROJECTS })
              }
              onPress={() => setShowAll((current) => !current)}
            />
          ) : null}
        </SettingsSection>
      ) : null}
      {excluded.length > 0 ? (
        <SettingsSection title={gt("Not matched to a project")}>
          <View className="flex-row flex-wrap">
            {excluded.map(({ label, totals }, index) => (
              <UsageBreakdownRow
                key={label}
                index={index}
                columns={columns}
                title={label}
                {...figures(totals)}
              />
            ))}
          </View>
        </SettingsSection>
      ) : null}
    </>
  );
}
