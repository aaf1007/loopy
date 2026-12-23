import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, StorageCleanupReportEntry } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { formatBytes } from "../../lib/formatBytes";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { SettingsScreen } from "./components/SettingsScreen";
import { lastCleanupReport, lastCleanupText } from "./components/storageCleanupText";

/** What one environment's last cleanup removed or kept, and why. */
export function SettingsStorageCleanupRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const { environmentId } = route.params;
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const label =
    useAtomValue(environmentPresentations.presentationAtom(environmentId))?.entry.target.label ??
    environmentId;
  const query = useAtomValue(serverEnvironment.storageCleanupReport({ environmentId, input: {} }));
  const report = lastCleanupReport(query);
  const omitted = report?.omittedCount ?? 0;

  return (
    <SettingsScreen title={gt("Last run")}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        className="flex-1"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        contentInsetAdjustmentBehavior="automatic"
        data={report?.entries ?? []}
        estimatedItemSize={120}
        keyExtractor={(entry, index) => `${index}:${entry.path ?? entry.kind}`}
        ListHeaderComponent={
          <View className="gap-1 px-4 py-3">
            <Text className="text-base text-foreground">{label}</Text>
            <Text className="text-sm text-foreground-muted">
              {lastCleanupText(query, messages, locale)}
            </Text>
          </View>
        }
        ListFooterComponent={
          report === null || (report.entries.length > 0 && omitted === 0) ? null : (
            <Text className="px-4 py-3 text-sm text-foreground-muted">
              {omitted > 0
                ? gt(
                    "{omitted, plural, one {{environment}: {count} more results.} other {{environment}: {count} more results.}}",
                    { omitted, environment: label, count: omitted.toLocaleString(locale) },
                  )
                : gt("Nothing needed cleanup.")}
            </Text>
          )
        }
        renderItem={({ item }) => <CleanupResultRow entry={item} />}
        showsVerticalScrollIndicator={false}
      />
    </SettingsScreen>
  );
}

function CleanupResultRow({ entry }: { readonly entry: StorageCleanupReportEntry }) {
  const gt = useGT();
  const locale = useLocale();
  // A folder no thread uses is named in full, since only a person can remove it.
  const name =
    entry.kind === "worktree"
      ? ((entry.threadId === null
          ? entry.path
          : entry.path?.split(/[\\/]/).filter(Boolean).at(-1)) ?? gt("Worktrees"))
      : entry.kind === "logs"
        ? gt("Rotated logs")
        : gt("Browser artifacts");
  const detail =
    entry.outcome === "failed"
      ? gt("Failed")
      : [
          entry.kind !== "worktree" && entry.files !== null
            ? gt("{count, plural, one {{formatted} file} other {{formatted} files}}", {
                count: entry.files,
                formatted: entry.files.toLocaleString(locale),
              })
            : null,
          entry.bytes !== null ? formatBytes(entry.bytes) : null,
        ]
          .filter(Boolean)
          .join(" · ");
  const places = [
    { label: gt("Project"), value: entry.projectPath },
    { label: gt("Folder"), value: entry.path },
    { label: gt("Thread"), value: entry.threadTitle },
  ].filter(({ value }) => value !== null && value !== "");

  return (
    <View
      accessible
      accessibilityLabel={[
        name,
        detail,
        entry.reason,
        ...places.map(({ label, value }) => `${label} ${value}`),
      ]
        .filter(Boolean)
        .join(", ")}
      className="border-t border-border-subtle bg-grouped-card"
    >
      <ListRowLayout
        label={name}
        description={entry.reason}
        detail={detail}
        tone={entry.outcome === "failed" ? "danger" : "default"}
        meta={places.map(({ label, value }) => (
          <Text key={label} textRole="footnote" className="text-foreground" selectable>
            <Text textRole="footnote" className="text-foreground-muted">
              {label}
            </Text>{" "}
            {value}
          </Text>
        ))}
      />
    </View>
  );
}
