import { workspaceComparison } from "@t3tools/client-runtime/markdown-images";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View, useWindowDimensions } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { parseMarkdown } from "../../lib/markdownDocument";
import type { MarkdownImageRenderer } from "../../native/SelectableMarkdownText";

export function replyComparison(text: string, root: string | null | undefined) {
  return workspaceComparison(text, root, (markdown) =>
    parseMarkdown(markdown).children.flatMap((block) =>
      block.type === "paragraph"
        ? block.children.flatMap((node) =>
            node.type === "image"
              ? [{ href: node.url, alt: node.alt ?? null, title: node.title ?? null }]
              : [],
          )
        : [],
    ),
  );
}

export function ReplyComparison({
  comparison,
  renderImage,
}: {
  comparison: NonNullable<ReturnType<typeof replyComparison>>;
  renderImage: MarkdownImageRenderer;
}) {
  const gt = useGT();
  const [selected, select] = useState(1);
  const { fontScale } = useWindowDimensions();
  const labels = [gt("Before"), gt("After")];
  const frame = comparison.images[selected]!;
  return (
    <View className="mt-1">
      <View className={fontScale > 1.25 ? "mb-1 self-start" : "absolute start-2 top-0 z-10"}>
        <View className="flex-row items-center">
          <View className="absolute inset-x-0 inset-y-1 rounded-full bg-black/70" />
          {labels.map((label, index) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityState={{ selected: selected === index }}
              className="min-h-[44px] min-w-[44px] justify-center px-0.5 active:opacity-75"
              onPress={() => select(index)}
            >
              <Text
                className={`rounded-full px-3 py-1.5 text-center font-t3-medium text-xs ${
                  selected === index ? "bg-white text-black" : "text-white"
                }`}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View key={frame.href}>
        {renderImage({ ...frame, alt: frame.title ?? labels[selected]! })}
      </View>
    </View>
  );
}
