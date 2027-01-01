import { useAtom, useAtomValue } from "@effect/atom-react";
import { sideComposer, sideRequest, type SideDraft } from "@t3tools/client-runtime/assignment-chat";
import {
  assignmentChatKey,
  type EnvironmentId,
  type AssignmentChat,
  type SideSnapshot,
  type RunId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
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
  pausedRunId,
  completed,
  hasResult,
  onSend,
}: {
  environmentId: EnvironmentId;
  target: AssignmentChat;
  feed: SideSnapshot;
  pausedRunId: RunId | undefined;
  completed: boolean;
  hasResult: boolean;
  onSend: () => void;
}) {
  const gt = useGT();
  const { data, isSuccess } = useMobileBots(environmentId);
  const name = target.assignment.member?.name ?? gt("Subagent");
  const lead = data?.bots.find((bot) => bot.id === target.assignment.lead.id);
  const [draft, save] = useAtom(drafts(JSON.stringify([environmentId, assignmentChatKey(target)])));
  const canCheck = useAtomValue(serverEnvironment.botsSideCheck.permissionAtom(environmentId));
  const startCheck = useAtomCommand(serverEnvironment.botsSideCheck, { reportFailure: false });
  const post = useAtomCommand(serverEnvironment.botsSidePost, { reportFailure: false });
  const canResume = useAtomValue(
    serverEnvironment.botsResumeAssignment.permissionAtom(environmentId),
  );
  const resume = useAtomCommand(serverEnvironment.botsResumeAssignment, { reportFailure: false });
  const resumable =
    pausedRunId &&
    canResume &&
    isSuccess &&
    lead?.enabled &&
    data?.teammates?.some(
      (member) =>
        member.enabled &&
        member.id === target.assignment.member?.id &&
        member.membership.leadId === lead.id,
    );
  const pending = useRef(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { text, edit, check, offerCheck, offerFollowUp, placeholder } = sideComposer({
    ...feed,
    draft,
    canCheck,
    paused: !!pausedRunId,
  });
  const offerQuestion = !feed.messages.length && (!hasResult || feed.access.mode === "answer");
  const question = check ? gt("What did you leave untested?") : gt("What have you found?");
  async function send(value: SideDraft) {
    if (pending.current || !value?.text.trim()) return;
    pending.current = true;
    setPosting(true);
    setError(null);
    onSend();
    const request = sideRequest(target, value, canCheck);
    const result =
      request.kind === "check"
        ? await startCheck({ environmentId, input: request.input })
        : await post({ environmentId, input: request.input });
    pending.current = false;
    setPosting(false);
    if (result._tag === "Success") save((current) => (current?.id === value.id ? null : current));
    else setError(gt("Could not send message."));
  }
  async function restart() {
    if (!resumable || !pausedRunId || pending.current) return;
    pending.current = true;
    setPosting(true);
    setError(null);
    const result = await resume({ environmentId, input: { target, pausedRunId } });
    pending.current = false;
    setPosting(false);
    if (result._tag === "Failure") setError(gt("Could not resume the run"));
  }
  function suggest(value: string) {
    if (pending.current) return;
    const next = edit(value, uuidv4());
    save(next);
    void send(next);
  }
  const resolve = useMessages();
  return (
    <View className="gap-1 px-4">
      {!text && !posting && (resumable || offerCheck || offerFollowUp || offerQuestion) && (
        <View className="flex-row flex-wrap gap-x-2">
          {resumable && <Hint icon="play" label={gt("Resume")} press={() => void restart()} />}
          {(offerCheck || offerFollowUp) && (
            <Hint
              icon="flask"
              label={
                offerFollowUp ? gt("Follow-up · Test edge case") : gt("Check another edge case")
              }
              press={() => suggest("Check another edge case")}
            />
          )}
          {offerQuestion && <Hint label={question} press={() => suggest(question)} />}
        </View>
      )}
      {lead && (
        <Text className="px-2 pb-1 text-xs text-foreground-muted">
          {gt("{name} gets the result. This chat stays here.", { name: lead.name })}
        </Text>
      )}
      {error && (
        <Text accessibilityRole="alert" className="px-2 pb-1 text-sm text-danger-foreground">
          {error}
        </Text>
      )}
      <View className="flex-row items-end gap-1 rounded-[26px] bg-subtle p-1">
        <TextInput
          multiline
          maxLength={1600}
          editable={!posting}
          accessibilityLabel={gt("Side message to {name}", { name })}
          placeholder={placeholder(name, completed, resolve)}
          placeholderTextColorClassName="accent-foreground-muted"
          value={text}
          onChangeText={(value) => {
            setError(null);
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

function Hint({
  icon,
  label,
  press,
}: {
  icon?: "play" | "flask";
  label: string;
  press: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      className="min-h-[48px] max-w-full justify-center active:opacity-60"
      onPress={press}
    >
      <View className="flex-row items-center gap-1.5 rounded-full bg-subtle px-4 py-2">
        {icon && (
          <SymbolView name={icon} size={14} tintColorClassName="accent-adaptive-sky-600-400" />
        )}
        <Text
          className={
            icon ? "shrink text-sm text-adaptive-sky-600-400" : "shrink text-sm text-foreground"
          }
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}
