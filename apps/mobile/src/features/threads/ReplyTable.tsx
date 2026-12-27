import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import type { ReplyTable as Table } from "../../lib/replyPieces.types";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";

export function ReplyTable(props: {
  readonly table: Table;
  readonly markdown: string;
  readonly textStyle: NativeMarkdownTextStyle;
}) {
  const gt = useGT();
  const { rows, align } = props.table;
  const { color, strongColor, dividerColor, codeBlockBackgroundColor } = props.textStyle;
  const actions = [
    { id: "copy", title: gt("Copy", { $context: "verb" }), image: "doc.on.doc" },
    { id: "markdown", title: gt("Copy as Markdown"), image: "doc.text" },
  ];
  const copy = (action: string) => {
    if (action === "markdown") copyTextWithHaptic(props.markdown);
    if (action === "copy") copyTextWithHaptic(rows.map((row) => row.join("\t")).join("\n"));
  };
  // Let a description take up to twice the space of a short label or count.
  const weights = rows[0]!.map((_, column) =>
    Math.min(16, Math.max(8, ...rows.map((row) => row[column]!.length))),
  );
  const line = StyleSheet.hairlineWidth;
  return (
    <Menu
      shouldOpenOnLongPress
      actions={actions}
      onPressAction={({ nativeEvent }) => copy(nativeEvent.event)}
    >
      <Pressable
        accessible={false}
        style={{
          borderRadius: 8,
          overflow: "hidden",
          borderColor: dividerColor,
          borderWidth: line,
        }}
      >
        {rows.map((row, index) => (
          <View
            // oxlint-disable-next-line react/no-array-index-key -- Streamed rows append and can have identical values.
            key={index}
            accessible
            accessibilityRole={index === 0 ? "header" : "text"}
            accessibilityLabel={gt("Row {n}: {content}", { n: index + 1, content: row.join(", ") })}
            accessibilityActions={
              index === 0 ? actions.map(({ id, title }) => ({ name: id, label: title })) : undefined
            }
            onAccessibilityAction={({ nativeEvent }) => copy(nativeEvent.actionName)}
            style={{
              flexDirection: "row",
              backgroundColor: index === 0 ? codeBlockBackgroundColor : undefined,
              borderTopWidth: index === 0 ? 0 : line,
              borderColor: dividerColor,
            }}
          >
            {row.map((value, column) => (
              <Text
                // oxlint-disable-next-line react/no-array-index-key -- Columns stay fixed while the cell text changes.
                key={column}
                textRole="footnote"
                className={index === 0 ? "font-t3-bold" : "tabular-nums"}
                style={{
                  flex: weights[column],
                  color: index === 0 ? strongColor : color,
                  textAlign: align[column] ?? "auto",
                  paddingHorizontal: 7,
                  paddingVertical: 6,
                }}
              >
                {value}
              </Text>
            ))}
          </View>
        ))}
      </Pressable>
    </Menu>
  );
}
