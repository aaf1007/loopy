import type { AssignmentChat, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

export function SideReview({
  environmentId,
  target,
  id,
  initial,
  lead,
  destination,
  close,
}: {
  environmentId: EnvironmentId;
  target: AssignmentChat;
  id: string;
  initial: string;
  lead: string;
  destination: string;
  close: () => void;
}) {
  const gt = useGT();
  const header = useBarOverlap();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState((state) => state.isVisible);
  const [text, setText] = useState(initial);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const share = useAtomCommand(serverEnvironment.botsSideShare, { reportFailure: false });
  const approved = text.trim();
  const valid = approved.length > 0 && approved.length <= 2200;
  async function submit() {
    if (submitting.current || !valid) return;
    submitting.current = true;
    setPending(true);
    setFailed(false);
    const result = await share({ environmentId, input: { target, id, text: approved } });
    if (result._tag === "Success") return close();
    submitting.current = false;
    setPending(false);
    setFailed(true);
  }
  return (
    <KeyboardAvoidingView behavior="padding" automaticOffset className="flex-1">
      <ScrollView
        style={{ marginTop: header }}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 py-3"
      >
        <Text className="font-t3-medium text-lg text-foreground" accessibilityRole="header">
          {gt("Share with {name}", { name: lead })}
        </Text>
        <Text className="text-sm text-foreground-muted">
          {gt(
            "Only this message goes to {chat}. Sharing it won’t restart work or change the assignment.",
            { chat: destination },
          )}
        </Text>
        <TextInput
          multiline
          scrollEnabled
          editable={!pending}
          accessibilityLabel={gt("Message")}
          value={text}
          onChangeText={(value) => {
            setText(value);
            setFailed(false);
          }}
          textAlignVertical="top"
          className="min-h-28 max-h-56 rounded-2xl bg-subtle p-4 text-base text-foreground"
        />
        {approved.length > 2200 && (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {approved.length} / 2200
          </Text>
        )}
        {failed && (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {gt("Could not share message.")}
          </Text>
        )}
      </ScrollView>
      <View
        className="flex-row items-center gap-3 px-5 pt-2"
        style={{ paddingBottom: keyboard ? 8 : Math.max(insets.bottom, 12) }}
      >
        <Pressable
          accessibilityRole="button"
          disabled={pending}
          onPress={close}
          className="min-h-[48px] flex-1 items-center justify-center rounded-full bg-subtle px-3 active:opacity-60"
        >
          <Text className="text-center text-base text-foreground">{gt("Cancel")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: pending || !valid }}
          disabled={pending || !valid}
          onPress={() => void submit()}
          className="min-h-[48px] flex-1 items-center justify-center rounded-full bg-prominent-action px-3 active:opacity-60 disabled:opacity-40"
        >
          <Text className="text-center font-t3-medium text-base text-prominent-action-foreground">
            {gt("Share message")}
          </Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
