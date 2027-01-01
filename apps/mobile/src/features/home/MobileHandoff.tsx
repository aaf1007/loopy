import { handoffDraft, handoffEdit } from "@t3tools/client-runtime/bot-jobs";
import {
  MAX_BOT_HANDOFF_LENGTH,
  type BotHandoff,
  type BotSessionRequest,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ScrollView, View, type TextInputInstance, type ScrollViewInstance } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SessionDetails } from "../threads/BotSessionNotice";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

export function MobileHandoff({
  environmentId,
  input,
  name,
  project,
  close,
}: {
  environmentId: EnvironmentId;
  input: BotSessionRequest;
  name: string;
  project: string;
  close: () => void;
}) {
  const gt = useGT();
  const session = useAtomCommand(serverEnvironment.botsSession, { reportFailure: false });
  const [value, setValue] = useState<string>();
  const [recorded, setRecorded] = useState<BotHandoff>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const field = useRef<TextInputInstance>(null);
  function revealEditor() {
    if (field.current?.isFocused()) scroll.current?.scrollToEnd({ animated: false });
  }
  const preview = useEffectEvent((signal: AbortSignal) =>
    session({ environmentId, input }, { signal }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read the host preview for this sheet's fixed checkpoint until dismissed
  useEffect(() => {
    const controller = new AbortController();
    void preview(controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result._tag !== "Success") return setFailed(true);
      if (result.value.recorded) return setRecorded(result.value.brief);
      setValue(handoffDraft(result.value.brief));
    });
    return () => controller.abort();
  }, []);

  const { text, valid, tooLong } = handoffEdit(value ?? "");
  async function save() {
    if (!valid || saving.current) return;
    saving.current = true;
    setPending(true);
    setFailed(false);
    const result = await session({ environmentId, input: { ...input, text } });
    if (result._tag === "Success") return close();
    saving.current = false;
    setPending(false);
    setFailed(true);
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      automaticOffset
      className="w-full max-w-2xl flex-1 self-center"
    >
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        onLayout={revealEditor}
        onContentSizeChange={revealEditor}
        contentContainerClassName="gap-3 px-5 py-5"
      >
        <Text accessibilityRole="header" textRole="headline">
          {gt("Continue fresh")}
        </Text>
        {recorded ? (
          <>
            <Text>{gt("{name} already has a fresh session.", { name })}</Text>
            <SessionDetails environmentId={environmentId} brief={recorded} />
          </>
        ) : (
          <Text textRole="footnote" className="text-foreground-muted">
            {[project, input.branch].filter(Boolean).join(" · ")}
          </Text>
        )}
        {value !== undefined ? (
          <>
            <Text className="text-sm text-foreground-muted">
              {gt(
                "{name} continues automatically when context runs low. You can start fresh now with the handoff below. Your chat, working copy and running tasks stay in place.",
                { name },
              )}
            </Text>
            <Text textRole="headline">{gt("Handoff to {name}", { name })}</Text>
            <TextInput
              ref={field}
              multiline
              scrollEnabled
              editable={!pending}
              accessibilityLabel={gt("Handoff to {name}", { name })}
              value={value}
              onChangeText={(next) => {
                setValue(next);
                setFailed(false);
              }}
              textAlignVertical="top"
              className="min-h-32 max-h-64 rounded-2xl bg-subtle p-4 text-base text-foreground"
            />
            {tooLong && (
              <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
                {text.length} / {MAX_BOT_HANDOFF_LENGTH}
              </Text>
            )}
          </>
        ) : !failed && !recorded ? (
          <Text>{gt("Loading…")}</Text>
        ) : null}
        {failed && (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {gt("Couldn’t start a fresh session. Check the chat and try again.")}
          </Text>
        )}
      </ScrollView>
      <View className="gap-1 px-5 py-2">
        {value !== undefined && (
          <Button
            label={gt("Start fresh session")}
            fullWidth
            tone="contrast"
            onPress={() => void save()}
            disabled={!valid}
            loading={pending}
          />
        )}
        <Button
          label={value === undefined ? gt("Close") : gt("Cancel")}
          disabled={pending}
          fullWidth
          tone="text"
          onPress={close}
        />
      </View>
    </KeyboardAvoidingView>
  );
}
