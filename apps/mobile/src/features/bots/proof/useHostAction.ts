import { useAtomValue } from "@effect/atom-react";
import type { AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { useRef, useState } from "react";

import { useEnvironmentPresentation } from "../../../state/presentation";
import { useAtomCommand } from "../../../state/use-atom-command";

interface HostCommand<Input, A, E> extends AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: Input },
  A,
  E
> {
  readonly permissionAtom: (environmentId: EnvironmentId) => Atom.Atom<boolean>;
}

/** Whether this phone may act on the host right now. */
export function useHostReady<Input, A, E>(
  environmentId: EnvironmentId,
  command: HostCommand<Input, A, E>,
) {
  const allowed = useAtomValue(command.permissionAtom(environmentId));
  const { presentation } = useEnvironmentPresentation(environmentId);
  return !!(
    allowed &&
    presentation?.entry.enabled &&
    presentation.connection.phase === "connected"
  );
}

/** Sends one request at a time and never repeats it. A refusal asks for the current result. */
export function useHostAction<Input, A, E>(
  environmentId: EnvironmentId,
  command: HostCommand<Input, A, E>,
  onRefresh: () => void,
) {
  const send = useAtomCommand(command, { reportFailure: false });
  // A second tap can land before the disabled button renders.
  const sending = useRef(false);
  const [pending, setPending] = useState(false);
  const run = async (input: Input) => {
    if (sending.current) return null;
    sending.current = true;
    setPending(true);
    const result = await send({ environmentId, input });
    sending.current = false;
    setPending(false);
    if (result._tag === "Failure") onRefresh();
    return result;
  };
  return { run, pending };
}
