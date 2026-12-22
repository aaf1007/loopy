import { LegendList } from "@legendapp/list/react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  isListedThreadLineage,
  threadIssueKeysEqual,
  type ThreadIssueLink,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { issueEnvironment } from "../../state/issues";
import { useThreadSearch } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { PullRequestSearchSheet } from "../pull-requests/PullRequestSearchSheet";
import { issueTarget, type IssueParams } from "./issueParams";
import { useThreadIssueLinking } from "./useThreadIssueLinking";

/** Checks the threads an issue is linked to, and links or unlinks the one tapped. */
export function IssueThreadsScreen({ route }: StaticScreenProps<IssueParams>) {
  const gt = useGT();
  const { environmentId, input } = issueTarget(route.params);
  const detail = useEnvironmentQuery(issueEnvironment.detail({ environmentId, input })).data;
  const { canLink, pending, setLinked } = useThreadIssueLinking(environmentId);
  const projectNames = new Map(
    useProjects()
      .filter((project) => project.environmentId === environmentId)
      .map((project) => [project.id, project.title]),
  );
  const [query, setQuery] = useState("");
  // Mounts older settled threads matching the query, which shells may leave out.
  useThreadSearch([environmentId], query, { titlesOnly: true });
  const issue: Omit<ThreadIssueLink, "source" | "linkedAt"> | null = detail && {
    tracker: input.tracker,
    host: detail.host,
    scope: input.scope,
    key: input.key,
    projectId: input.projectId,
    url: detail.url,
    displayKey: detail.displayKey,
    title: detail.title,
  };
  const threads = useVisibleThreadShells().filter(
    (thread) => thread.environmentId === environmentId && thread.archivedAt === null,
  );
  const isLinked = (thread: (typeof threads)[number]) =>
    issue !== null && (thread.issues ?? []).some((link) => threadIssueKeysEqual(link, issue));
  // Linking updates a thread, so ordering by the live values would move the row that was tapped.
  const [opened] = useState(
    () => new Map(threads.map((thread) => [thread.id, { ...thread, linked: isLinked(thread) }])),
  );
  const needle = query.trim().toLocaleLowerCase();
  const rows = threads
    .filter(
      (thread) =>
        (isLinked(thread) || isListedThreadLineage(thread.lineage)) &&
        `${thread.title} ${projectNames.get(thread.projectId) ?? ""}`
          .toLocaleLowerCase()
          .includes(needle),
    )
    .map((thread) => ({ thread, order: opened.get(thread.id) ?? { ...thread, linked: false } }))
    .sort(
      (left, right) =>
        Number(right.order.linked) - Number(left.order.linked) ||
        right.order.updatedAt.localeCompare(left.order.updatedAt),
    )
    .map(({ thread }) => ({
      key: thread.id,
      title: thread.title.trim() || gt("Untitled thread"),
      project: projectNames.get(thread.projectId),
      linked: isLinked(thread),
    }));

  return (
    <PullRequestSearchSheet
      title={gt("Linked threads")}
      placeholder={gt("Search threads or projects...")}
      closeAccessibilityLabel={gt("Close linked threads")}
      clearAccessibilityLabel={gt("Clear thread search")}
      query={query}
      onQueryChange={setQuery}
    >
      {({ paddingBottom }) => (
        <LegendList
          renderScrollComponent={NativeScrollView}
          data={rows}
          keyExtractor={(row) => row.key}
          extraData={[rows, pending]}
          estimatedItemSize={64}
          recycleItems
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom }}
          ListEmptyComponent={
            <Text className="p-5 text-center text-sm text-foreground-muted">
              <T>No active threads found.</T>
            </Text>
          }
          renderItem={({ item, index }) => (
            <SelectionRow
              icon="bubble.left"
              title={item.title}
              {...(item.project ? { subtitle: item.project } : {})}
              role="checkbox"
              selected={item.linked}
              disabled={issue === null || !canLink || pending}
              isFirst={index === 0}
              isLast={index === rows.length - 1}
              onPress={() => {
                if (issue === null) return;
                void Haptics.selectionAsync();
                void setLinked(item.key, issue, !item.linked);
              }}
            />
          )}
        />
      )}
    </PullRequestSearchSheet>
  );
}
