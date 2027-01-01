import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, OrchestrationV2TurnItem } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { environmentThreadDetails } from "../../state/threads";
import { MobileAssignmentAvatar } from "../threads/MobileBots";
import { SideChatButton } from "./MobileSideChat";

type Notice = Extract<OrchestrationV2TurnItem, { type: "system_notice" }>;

export function SharedReply({
  environmentId,
  notice,
  source,
}: {
  environmentId: EnvironmentId;
  notice: Pick<Notice, "threadId" | "message">;
  source: NonNullable<Notice["sideShare"]>;
}) {
  const gt = useGT();
  const task = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, notice.threadId)),
    (detail) =>
      detail?.projection.subagents.find(
        (agent) =>
          agent.id === source.taskId &&
          agent.threadId === notice.threadId &&
          agent.botAssignment?.lead.id === source.leadId,
      ),
  );
  const name = source.name ?? gt("Subagent");
  return (
    <View className="my-2 ml-2 border-l-2 border-adaptive-sky-600-400 pl-3">
      <View className="flex-row items-center gap-2">
        {task?.botAssignment?.member && (
          <MobileAssignmentAvatar environmentId={environmentId} assignment={task.botAssignment}>
            {null}
          </MobileAssignmentAvatar>
        )}
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
          {source.edited
            ? gt("Shared from {name} · edited by you", { name })
            : gt("Shared from {name}", { name })}
        </Text>
        {task && <SideChatButton environmentId={environmentId} task={task} />}
      </View>
      <Text selectable className="pb-1 text-base text-foreground">
        {notice.message}
      </Text>
    </View>
  );
}
