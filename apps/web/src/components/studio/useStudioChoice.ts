import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedProjectRef, StudioChoice, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

export function useStudioChoice(
  { environmentId, projectId }: ScopedProjectRef,
  threadId?: ThreadId,
) {
  const gt = useGT();
  const input = { projectId, ...(threadId ? { threadId } : {}) };
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.studioPreferences({ environmentId, input }),
  );
  const allowed = useAtomValue(serverEnvironment.studioChoose.permissionAtom(environmentId));
  const choose = useAtomCommand(serverEnvironment.studioChoose, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  async function save(choice: StudioChoice) {
    if (!allowed || saving) return false;
    setSaving(true);
    setFailure("");
    const result = await choose({ environmentId, input: { ...input, choice } });
    setSaving(false);
    if (result._tag === "Success") return true;
    const cause = squashAtomCommandFailure(result);
    setFailure(cause instanceof Error ? cause.message : gt("Could not change the workflow."));
    return false;
  }
  return {
    prefs: data,
    error: failure || error,
    saving,
    allowed,
    save,
    clear: () => setFailure(""),
  };
}
