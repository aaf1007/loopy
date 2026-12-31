import { formatHostTime } from "@t3tools/client-runtime/bot-jobs";
import { useBriefReasons } from "./useBriefReasons";
import type { BotBriefItem, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { BriefAppCard, briefDate, type ReplyActions } from "./BriefAppCard";
import type { AppItem } from "./briefSources";
import type { useBrief } from "./useBrief";

type Row = { rank: number } & ({ app: AppItem } | { work: BotBriefItem });

export function BriefResults({
  brief,
  onEdit,
  projects,
}: {
  brief: ReturnType<typeof useBrief>;
  onEdit: ReplyActions["onEdit"];
  projects: readonly { id: ProjectId; title: string }[];
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  const { items, projects: work, unavailableProjects, context, zone, busy } = brief;
  const apps = context?.apps;
  const reason = useBriefReasons();
  const coverage = {
    checked: gt("Checked"),
    offline: gt("Offline"),
    limited: gt("Rate limited"),
    incomplete: gt("Some records could not be read"),
    denied: gt("Access denied"),
    truncated: gt("Partial · 50 record limit"),
  };
  const rows: Row[] = [];
  for (const item of work?.items ?? []) {
    const decision = item.reason === "approval" || item.reason === "question";
    rows.push({ work: item, rank: decision ? 1 : item.reason === "review" ? 5 : 2 });
  }
  for (const app of items) {
    const due = app.entry?.due;
    const urgent = due && apps && Date.parse(due) <= Date.parse(apps.observedAt) + 86_400_000;
    rows.push({
      app,
      rank: urgent
        ? 0
        : app.saved?.review
          ? 1
          : app.related.length
            ? 2
            : app.source.kind === "mail"
              ? 3
              : 4,
    });
  }
  rows.sort((a, b) => a.rank - b.rank);
  const compact = rows.filter((row, i) => i < 3 || ("app" in row && row.app.edit));
  const partial =
    apps?.coverage.some((record) => record.state !== "checked") || unavailableProjects.length;
  const observed = work ?? apps;
  const times = { timeZone: zone, hostOffsetsMs: observed?.hostOffsetsMs };
  const checked = observed && formatHostTime(times, observed.observedAt, { timeStyle: "short" });
  const workDate = (at: string) =>
    briefDate(at, { timeZone: zone, hostOffsetsMs: work?.hostOffsetsMs });
  const appDate = (at: string) =>
    briefDate(at, { timeZone: zone, hostOffsetsMs: apps?.hostOffsetsMs });
  return (
    <View className="gap-3">
      <View className="gap-1" accessibilityLiveRegion="polite">
        {observed && checked && (
          <>
            <Text className="text-sm text-foreground-muted">
              {work
                ? gt("Checked at {time} · {count} working", { time: checked, count: work.working })
                : gt("Checked at {time}", { time: checked })}
            </Text>
            <Text className="text-sm text-foreground-muted">
              {formatHostTime(times, observed.observedAt, { dateStyle: "medium" })} · {zone}
            </Text>
          </>
        )}
        {apps?.coverage.map((record) => {
          const source = context?.sources.find((item) => item.key === record.key);
          if (!source) return null;
          return (
            <Text key={record.key} className="text-sm">
              {source.label} · {source.account} · {coverage[record.state]}
              {record.state !== "checked" &&
                (record.lastSuccess
                  ? gt(" · Last checked {time}", { time: appDate(record.lastSuccess) })
                  : gt(" · No successful read"))}
            </Text>
          );
        })}
        {!!unavailableProjects.length && (
          <Text>
            {gt("Could not check {projects}. Refresh or change sources.", {
              projects: projects
                .filter((p) => unavailableProjects.includes(p.id))
                .map((p) => p.title)
                .join(", "),
            })}
          </Text>
        )}
        {apps?.coverage.some((record) => record.state !== "checked") && (
          <Text>{gt("Coverage is incomplete. Check access or change sources and refresh.")}</Text>
        )}
        {work && work.total > work.items.length && (
          <Text>{gt("Showing the top three project decisions. Open Work for the full list.")}</Text>
        )}
        {!rows.length && !partial && !brief.notice && (
          <Text>{gt("No new items in the selected sources.")}</Text>
        )}
      </View>
      {(all ? rows : compact).map((row) => {
        if ("app" in row)
          return (
            context && (
              <BriefAppCard
                key={row.app.source.key + ":" + row.app.id}
                item={row.app}
                context={context}
                busy={busy}
                onEdit={onEdit}
                onSave={brief.onSave}
              />
            )
          );
        const item = row.work;
        return (
          <Pressable
            key={item.threadId}
            accessibilityRole="link"
            disabled={busy}
            accessibilityHint={gt("Open {title}", { title: item.title })}
            onPress={() => void brief.open(item)}
            className="min-h-14 flex-row items-center gap-3 rounded-[20px] bg-grouped-card p-4 active:opacity-70"
          >
            <View className="flex-1 gap-1">
              <Text className="font-t3-medium text-base">{item.title || gt("Project thread")}</Text>
              <Text
                className={
                  item.reason === "review" || item.reason === "stale"
                    ? "text-sm text-foreground-muted"
                    : "text-sm font-t3-medium text-warning-foreground"
                }
              >
                {reason[item.reason]}
              </Text>
              <Text className="text-sm text-foreground-muted">
                {projects.find((p) => p.id === item.projectId)?.title} · {workDate(item.updatedAt)}
              </Text>
            </View>
            <SymbolView name="chevron.right" size={15} tintColorClassName="accent-icon-muted" />
          </Pressable>
        );
      })}
      {rows.length > compact.length && (
        <Button
          label={
            all ? gt("Show less") : gt("Show {count} more", { count: rows.length - compact.length })
          }
          tone="text"
          onPress={() => setAll(!all)}
        />
      )}
    </View>
  );
}
