import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";

export function ChatBubble({ text, mine }: { text: string; mine?: boolean }) {
  return (
    <View
      className={
        mine
          ? "max-w-[88%] self-end rounded-2xl rounded-br bg-subtle-strong px-4 py-3"
          : "max-w-[88%] self-start rounded-2xl rounded-bl bg-subtle px-4 py-3"
      }
    >
      <Text selectable className="text-base text-foreground">
        {text}
      </Text>
    </View>
  );
}
