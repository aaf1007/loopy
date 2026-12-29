import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, LearnedCheckAction, ProjectObservation } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

type Change<A> = A extends unknown ? Omit<A, "id" | "revision"> : never;

export function useCanLearn(environmentId: EnvironmentId) {
  const host = useEnvironment(environmentId);
  const allowed = useAtomValue(serverEnvironment.learnedCheckAction.permissionAtom(environmentId));
  return !!(
    allowed &&
    host?.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.learnedChecks
  );
}

/** One bot's reusable checks. Nothing stays on screen once the host stops confirming it. */
export function useLearnedChecks(environmentId: EnvironmentId, botId: string | null) {
  const gt = useGT();
  const available = useCanLearn(environmentId) && botId !== null;
  const query = useEnvironmentQuery(
    available ? serverEnvironment.learnedCheckFeed({ environmentId, input: { id: botId } }) : null,
  );
  const data = available && query.isSuccess ? query.data : null;
  const action = useAtomCommand(serverEnvironment.learnedCheckAction, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (
    change: Change<LearnedCheckAction>,
  ): Promise<{ observation?: ProjectObservation } | null> => {
    if (pending || !data || botId === null) return null;
    setPending(true);
    setError(null);
    const input: LearnedCheckAction = { ...change, id: botId, revision: data.revision };
    const result = await action({ environmentId, input });
    setPending(false);
    if (result._tag === "Success") return result.value;
    setError(
      change.action === "check" || change.action === "renew"
        ? gt("Couldn’t check this file in the project. Nothing changed.")
        : errorCode(squashAtomCommandFailure(result)) === "conflict"
          ? gt("This check or its project changed. Review the current details and try again.")
          : gt("Could not save changes."),
    );
    return null;
  };
  return {
    data,
    available,
    failed: available && !!query.error,
    retry: query.refresh,
    submit,
    pending,
    error,
  };
}

const errorCode = (cause: unknown) =>
  typeof cause === "object" && cause && "code" in cause ? cause.code : null;
