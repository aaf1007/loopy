import { LegendList } from "@legendapp/list/react-native";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { useImperativeHandle, useState, type ReactElement, type Ref } from "react";
import { Pressable, View } from "react-native";

import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useContentBottomInset, useContentTopInset } from "../../components/ui/useBarInset";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { fileContentExcerpt, type FileContentRow } from "./fileContentRows";
import { useFileContentSearch, type FileContentSearchOptions } from "./useFileContentSearch";

export type FileSearchScope = "names" | "contents";

export interface FileContentSearchHandle {
  readonly refresh: () => void;
}

/** Chooses what a file search looks at. Shown only while there is a query. */
export function FileSearchScopeControl(props: {
  readonly value: FileSearchScope;
  readonly onChange: (value: FileSearchScope) => void;
}) {
  const gt = useGT();
  return (
    <View className="px-4 pb-2">
      <SegmentedControl<FileSearchScope>
        size="compact"
        options={[
          { value: "names", label: gt("Names", { $context: "search file names" }) },
          { value: "contents", label: gt("Contents", { $context: "search text inside files" }) },
        ]}
        selected={props.value}
        onSelect={props.onChange}
      />
    </View>
  );
}

function ContentRow(props: {
  readonly row: FileContentRow;
  readonly onOpen: (path: string, line?: number) => void;
}) {
  const { row, onOpen } = props;
  const gt = useGT();
  if (row.kind === "file") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={row.path}
        className="mx-2 min-h-11 flex-row items-center gap-2 rounded-xl px-2 pt-2 active:bg-subtle"
        onPress={() => onOpen(row.path)}
      >
        <PierreEntryIcon path={row.path} kind="file" size={16} />
        <Text className="shrink-0 text-sm font-t3-bold text-foreground" numberOfLines={1}>
          {row.name}
        </Text>
        <Text
          className="min-w-0 flex-1 text-xs text-foreground-muted"
          ellipsizeMode="head"
          numberOfLines={1}
        >
          {row.directory}
        </Text>
        <Text className="text-xs text-foreground-muted">{row.matchCount}</Text>
      </Pressable>
    );
  }
  const { match } = row;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Line {line}: {text}", {
        line: match.lineNumber,
        text: match.lineContent.trim().slice(0, 200),
      })}
      className="mx-2 min-h-11 flex-row items-center gap-3 rounded-xl px-2 py-1.5 active:bg-subtle"
      onPress={() => onOpen(match.path, match.lineNumber)}
    >
      <Text className="w-10 text-right font-mono text-2xs text-foreground-muted">
        {match.lineNumber}
      </Text>
      <Text className="min-w-0 flex-1 font-mono text-xs text-foreground-muted" numberOfLines={2}>
        {fileContentExcerpt(match).map((part) => (
          <Text
            key={part.start}
            className={
              part.matched
                ? "bg-primary/20 font-mono text-xs text-foreground"
                : "font-mono text-xs text-foreground-muted"
            }
          >
            {part.text}
          </Text>
        ))}
      </Text>
    </Pressable>
  );
}

/** Lines of the workspace's files that contain the query. */
export function FileContentSearch({
  ref,
  ...props
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly query: string;
  readonly ref?: Ref<FileContentSearchHandle>;
  readonly header: ReactElement;
  readonly onOpen: (path: string, line?: number) => void;
}) {
  const gt = useGT();
  const [options, setOptions] = useState<FileContentSearchOptions>({
    caseSensitive: false,
    wholeWord: false,
    useRegex: false,
  });
  const search = useFileContentSearch({ ...props, options });
  const { refresh } = search;
  useImperativeHandle(ref, () => ({ refresh }), [refresh]);
  const top = useContentTopInset();
  const bottom = useContentBottomInset();
  const option = (key: keyof FileContentSearchOptions, label: string) => (
    <Chip
      label={label}
      selected={options[key]}
      onPress={() => setOptions({ ...options, [key]: !options[key] })}
    />
  );
  const { onOpen } = props;
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      nestedScrollEnabled={false}
      contentInset={{ top, bottom }}
      alwaysBounceVertical
      className="flex-1"
      data={search.rows}
      extraData={onOpen}
      keyExtractor={(row) => row.key}
      getItemType={(row) => row.kind}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustsScrollIndicatorInsets
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      estimatedItemSize={44}
      recycleItems
      contentContainerStyle={{ paddingTop: 8, paddingBottom: 8 }}
      renderItem={({ item }) => <ContentRow row={item} onOpen={onOpen} />}
      ListHeaderComponent={
        <>
          {props.header}
          <View className="flex-row flex-wrap gap-2 px-4 pb-2">
            {option("caseSensitive", gt("Match case"))}
            {option("wholeWord", gt("Match whole word"))}
            {option("useRegex", gt("Use regular expression"))}
          </View>
          {search.error && search.rows.length > 0 ? (
            <Text accessibilityRole="alert" className="mx-4 my-2 text-xs text-foreground-muted">
              {search.error}
            </Text>
          ) : null}
          {search.truncated ? (
            <Text className="mx-4 my-2 text-xs text-foreground-muted">
              <T>More search results available. Refine your search to see them.</T>
            </Text>
          ) : null}
        </>
      }
      ListEmptyComponent={
        <View className="px-4 py-5">
          {search.isPending ? (
            <AppActivityIndicator size="small" />
          ) : search.error ? (
            <>
              <Text accessibilityRole="alert" className="text-sm text-foreground-muted">
                {search.error}
              </Text>
              <View className="mt-3">
                <Button label={gt("Try again")} tone="secondary" onPress={search.refresh} />
              </View>
            </>
          ) : (
            <Text className="text-sm text-foreground-muted">
              <T>No results found.</T>
            </Text>
          )}
        </View>
      }
    />
  );
}
