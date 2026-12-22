import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ScheduledTaskRow } from "../settings/components/ScheduledTaskRow";

/** Scheduled tasks bound to this thread; nothing while it has none. */
export function ThreadAutomationsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onEdit: (task: ScheduledTask) => void;
  readonly onManage: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs();
  const { environmentId, threadId } = props;
  const query = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const tasks = query.data?.tasks.filter((task) => task.threadId === threadId) ?? [];
  const canOperate = useAtomValue(
    serverEnvironment.runScheduledTaskNow.permissionAtom(environmentId),
  );
  const setEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "thread automation toggle",
    reportFailure: false,
  });
  const runNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "thread automation run now",
    reportFailure: false,
  });
  const [isBusy, setIsBusy] = useState(false);

  if (query.error === null && tasks.length === 0) return null;

  const act = async (
    failureTitle: string,
    command: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    if (isBusy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    setIsBusy(true);
    const result = await command();
    setIsBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(failureTitle, thrownErrorMessage(error, m) ?? String(error));
    }
  };

  return (
    <ListSection title={gt("Automations")}>
      {tasks.map((task, index) => (
        <ScheduledTaskRow
          key={task.id}
          task={task}
          timeZone={query.data?.timeZone}
          now={now}
          separated={index > 0}
          disabled={!canOperate || isBusy}
          runDisabled={task.lastRunStatus === "running"}
          onEdit={() => props.onEdit(task)}
          onToggle={() =>
            void act(gt("Could not update automation"), () =>
              setEnabled({ environmentId, input: { id: task.id, enabled: !task.enabled } }),
            )
          }
          onRun={() =>
            void act(gt("Could not run automation"), () =>
              runNow({ environmentId, input: { id: task.id } }),
            )
          }
        />
      ))}
      {query.error !== null ? (
        <Text className="p-4 text-sm text-danger-foreground">
          <T>
            Could not load automations: <Var>{query.error}</Var>
          </T>
        </Text>
      ) : null}
      <ListRow icon="gearshape" label={gt("Manage scheduled tasks")} onPress={props.onManage} />
    </ListSection>
  );
}
