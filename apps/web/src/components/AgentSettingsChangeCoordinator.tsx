import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { AgentSettingsChange, EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { m } from "../i18n/messages";
import { agentSettingsChangeEnvironment } from "../state/agentSettingsChanges";
import { useEnvironments } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import {
  AgentSettingsChangeDescription,
  AgentSettingsChangeTitle,
} from "./AgentSettingsChangeNotice";
import { toastManager } from "./ui/toast";
import { stackedThreadToast } from "./ui/toastHelpers";

/** Shows each setting an agent changed until someone undoes or keeps it. */
export function AgentSettingsChangeCoordinator() {
  const { environments } = useEnvironments();
  return environments.map((environment) =>
    environment.serverConfig?.environment.capabilities.agentSettingsChanges === true ? (
      <EnvironmentAgentSettingsChanges
        key={environment.environmentId}
        environmentId={environment.environmentId}
        environmentLabel={environment.label}
      />
    ) : null,
  );
}

interface EnvironmentProps {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}

function EnvironmentAgentSettingsChanges(props: EnvironmentProps) {
  const { environmentId } = props;
  const pending = useEnvironmentQuery(
    agentSettingsChangeEnvironment.pending({ environmentId, input: {} }),
  );
  return (pending.data ?? []).map((change) => (
    <AgentSettingsChangeToast key={change.id} {...props} change={change} />
  ));
}

function AgentSettingsChangeToast({
  change,
  environmentId,
  environmentLabel,
}: EnvironmentProps & { readonly change: AgentSettingsChange }) {
  const undo = useAtomCommand(agentSettingsChangeEnvironment.undo, { reportFailure: false });
  const keep = useAtomCommand(agentSettingsChangeEnvironment.keep, { reportFailure: false });
  const [{ answering, failure }, setAnswer] = useState<{
    readonly answering: boolean;
    readonly failure: unknown;
  }>({ answering: false, failure: null });
  const toastId = useRef<string | null>(null);

  const answer = async (command: typeof undo | typeof keep) => {
    setAnswer({ answering: true, failure: null });
    const result = await command({ environmentId, input: { changeId: change.id } });
    setAnswer({
      answering: false,
      failure:
        result._tag === "Failure" && !isAtomCommandInterrupted(result)
          ? squashAtomCommandFailure(result)
          : null,
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens and updates this change's imperative toastManager toast
  useEffect(() => {
    const options = stackedThreadToast({
      type: failure === null ? "info" : "error",
      title: (
        <AgentSettingsChangeTitle
          target={change.target}
          environmentId={environmentId}
          environmentLabel={environmentLabel}
        />
      ),
      description: (
        <AgentSettingsChangeDescription
          change={change}
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          failure={failure}
        />
      ),
      timeout: 0,
      actionProps: {
        children: m(msg("Undo")),
        disabled: answering,
        onClick: () => void answer(undo),
      },
      data: {
        hideCopyButton: true,
        secondaryActionProps: {
          children: m(msg("Keep", { $context: "verb, keep the settings an agent changed" })),
          disabled: answering,
          onClick: () => void answer(keep),
        },
      },
    });
    // Dismissing the toast is not an answer: the change is offered again when the app reloads.
    if (toastId.current === null) toastId.current = toastManager.add(options);
    else toastManager.update(toastId.current, options);
  }, [answer, answering, change, environmentId, environmentLabel, failure, keep, undo]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the imperative toast once the change is answered or its environment goes away
  useEffect(
    () => () => {
      if (toastId.current !== null) toastManager.close(toastId.current);
      toastId.current = null;
    },
    [],
  );

  return null;
}
