import { LegendList } from "@legendapp/list/react-native";
import { formatDiffCount } from "@t3tools/client-runtime/diff-count";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { PaneListItem } from "../../components/ui/PaneListItem";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import type { ReviewRenderableFile } from "./reviewModel";

export type ReviewListedFile = Pick<
  ReviewRenderableFile,
  "id" | "path" | "changeType" | "additions" | "deletions"
>;

/** The files of the shown diff. Pressing the selected one deselects it. */
export function ReviewFileList(props: {
  readonly files: ReadonlyArray<ReviewListedFile>;
  readonly selectedFileId: string | null;
  readonly onSelectFile: (fileId: string | null) => void;
  /** Null while this connection cannot read files. */
  readonly onOpenFile: ((path: string) => void) | null;
}) {
  const gt = useGT();
  const { files, selectedFileId, onSelectFile, onOpenFile } = props;
  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      data={files}
      // Rows keep their callbacks until extraData changes; they read collapsed files.
      extraData={[selectedFileId, onSelectFile, onOpenFile]}
      keyExtractor={(file) => file.id}
      estimatedItemSize={64}
      recycleItems
      nestedScrollEnabled
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 8 }}
      renderItem={({ item: file }) => {
        const selected = selectedFileId === file.id;
        return (
          <View className="flex-row items-center">
            <View className="min-w-0 flex-1">
              <PaneListItem
                selected={selected}
                onPress={() => onSelectFile(selected ? null : file.id)}
              >
                <Text
                  className={
                    selected
                      ? "text-xs font-t3-bold text-foreground"
                      : "text-xs font-t3-medium text-foreground-secondary"
                  }
                  numberOfLines={2}
                >
                  {file.path}
                </Text>
                <View className="mt-1 flex-row gap-2">
                  <Text className="text-2xs font-t3-bold text-adaptive-emerald-700-300">
                    +{formatDiffCount(file.additions)}
                  </Text>
                  <Text className="text-2xs font-t3-bold text-adaptive-rose-700-300">
                    -{formatDiffCount(file.deletions)}
                  </Text>
                </View>
              </PaneListItem>
            </View>
            {onOpenFile && file.changeType !== "deleted" ? (
              <IconButton
                icon="doc.text"
                accessibilityLabel={gt("Open {name}", { name: file.path })}
                tintColorClassName="accent-icon-subtle"
                onPress={() => onOpenFile(file.path)}
              />
            ) : null}
          </View>
        );
      }}
    />
  );
}
