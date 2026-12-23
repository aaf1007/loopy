import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

/** One model or project in a Usage breakdown. Read aloud as a single item. */
export function UsageBreakdownRow(props: {
  readonly index: number;
  readonly columns: 1 | 2;
  readonly color?: string;
  readonly title: string;
  readonly detail: string;
  readonly value: string;
}) {
  const { index, columns } = props;
  return (
    <View
      accessible
      accessibilityLabel={[props.title, props.value, props.detail].join(", ")}
      className={cn(
        "flex-row items-center gap-3 p-4",
        index >= columns && "border-t border-border-subtle",
        index % columns === 1 && "border-l border-border-subtle",
      )}
      style={{ width: `${100 / columns}%` }}
    >
      {props.color ? (
        <View className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: props.color }} />
      ) : null}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base text-foreground" numberOfLines={1}>
          {props.title}
        </Text>
        <Text className="text-sm text-foreground-muted">{props.detail}</Text>
      </View>
      <Text className="text-base tabular-nums text-foreground">{props.value}</Text>
    </View>
  );
}
