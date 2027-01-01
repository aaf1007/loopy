import { useAtom, useAtomValue } from "@effect/atom-react";
import { sideComposer, sideRequest, type SideDraft } from "@t3tools/client-runtime/assignment-chat";
import {
  assignmentChatKey,
  type EnvironmentId,
  type AssignmentChat,
  type SideSnapshot,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { uuidv4 } from "../../lib/uuid";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMobileBots } from "../threads/MobileBots";

const drafts = Atom.family((_key: string) =>
  Atom.make<SideDraft>(null).pipe(Atom.setIdleTTL(30 * 60_000)),
);

export function SideComposer({
  environmentId,
  target,
  feed,
  paused,
  onSend,
}: {
  environmentId: EnvironmentId;
  target: AssignmentChat;
  feed: SideSnapshot;
  paused: boolean;
  onSend: () => void;
}) {
  const gt = useGT();
  const { data } = useMobileBots(environmentId);
  const name = target.assignment.member?.name ?? gt("Subagent");
  const lead = data?.bots.find((bot) => bot.id === target.assignment.lead.id);
  const [draft, save] = useAtom(drafts(JSON.stringify([environmentId, assignmentChatKey(target)])));
  const canCheck = useAtomValue(serverEnvironment.botsSideCheck.permissionAtom(environmentId));
  const startCheck = useAtomCommand(serverEnvironment.botsSideCheck, { reportFailure: false });
  const post = useAtomCommand(serverEnvironment.botsSidePost, { reportFailure: false });
  const pending = useRef(false);
  const [posting, setPosting] = useState(false);
  const [failed, setFailed] = useState(false);
  const { text, edit, check } = sideComposer({ ...feed, draft, canCheck, paused });
  const question = check ? gt("What did you leave untested?") : gt("What have you found?");
  async function send(value: SideDraft) {
    if (pending.current || !value?.text.trim()) return;
    pending.current = true;
    setPosting(true);
    setFailed(false);
    onSend();
    const request = sideRequest(target, value, canCheck);
    const result =
      request.kind === "check"
        ? await startCheck({ environmentId, input: request.input })
        : await post({ environmentId, input: request.input });
    pending.current = false;
    setPosting(false);
    if (result._tag === "Success") save((current) => (current?.id === value.id ? null : current));
    else setFailed(true);
  }
  const placeholder = gt("Message {name}…", { name });
  return (
    <View className="gap-1 px-4">
      {!text && !feed.messages.length && !posting && (
        <View className="flex-row flex-wrap">
          <Pressable
            accessibilityRole="button"
            className="min-h-[48px] justify-center active:opacity-60"
            onPress={() => {
              const value = edit(question, uuidv4());
              save(value);
              void send(value);
            }}
          >
            <Text className="rounded-full bg-subtle px-4 py-2 text-sm text-foreground">
              {question}
            </Text>
          </Pressable>
        </View>
      )}
      {lead && (
        <Text className="px-2 pb-1 text-xs text-foreground-muted">
          {gt("{name} gets the result. This chat stays here.", { name: lead.name })}
        </Text>
      )}
      {failed && (
        <Text accessibilityRole="alert" className="px-2 pb-1 text-sm text-danger-foreground">
          {gt("Could not send message.")}
        </Text>
      )}
      <View className="flex-row items-end gap-1 rounded-[26px] bg-subtle p-1">
        <TextInput
          multiline
          maxLength={1600}
          editable={!posting}
          accessibilityLabel={placeholder}
          placeholder={placeholder}
          placeholderTextColorClassName="accent-foreground-muted"
          value={text}
          onChangeText={(value) => {
            setFailed(false);
            save(edit(value, uuidv4()));
          }}
          className="max-h-36 min-h-[48px] min-w-0 flex-1 rounded-3xl border-0 bg-transparent px-4 py-3 text-base text-foreground"
        />
        <IconButton
          fullTouchTarget
          icon="arrow.up"
          variant="primary"
          accessibilityLabel={gt("Send message")}
          disabled={posting || !text.trim()}
          onPress={() => void send(draft)}
        />
      </View>
    </View>
  );
}
