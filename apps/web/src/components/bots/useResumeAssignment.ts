import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ResumeAssignment } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "../ui/toast";

export function useResumeAssignment(environmentId: EnvironmentId) {
  const gt = useGT();
  const allowed = useAtomValue(
    serverEnvironment.botsResumeAssignment.permissionAtom(environmentId),
  );
  const send = useAtomCommand(serverEnvironment.botsResumeAssignment, { reportFailure: false });
  const [pending, setPending] = useState(false);
  async function resume(tasks: readonly ResumeAssignment[]) {
    if (pending || !allowed || !tasks.length) return;
    setPending(true);
    const results = await Promise.all(tasks.map((input) => send({ environmentId, input })));
    setPending(false);
    if (results.some((result) => result._tag === "Failure"))
      toastManager.add({
        type: "error",
        title: gt("Could not resume the run"),
        description: gt("Open the task to check the teammate, branch and permissions."),
      });
  }
  return { allowed, pending, resume };
}
