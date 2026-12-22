import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadId,
  type ThreadIssueLink,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

type LinkedIssue = Omit<ThreadIssueLink, "source" | "linkedAt">;

/** Links an issue to a thread or removes the link, one change at a time. */
export function useThreadIssueLinking(environmentId: EnvironmentId) {
  const gt = useGT();
  const canLink = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const link = useAtomCommand(threadEnvironment.linkIssue, { reportFailure: false });
  const unlink = useAtomCommand(threadEnvironment.unlinkIssue, { reportFailure: false });
  const [pending, setPending] = useState(false);

  const setLinked = async (threadId: ThreadId, issue: LinkedIssue, linked: boolean) => {
    if (!canLink || pending) return;
    setPending(true);
    const { tracker, host, scope, key, projectId, url, displayKey, title } = issue;
    const issueKey = { tracker, host, scope, key };
    const result = await (linked
      ? link({
          environmentId,
          input: { threadId, ...issueKey, projectId, url, displayKey, title, source: "manual" },
        })
      : unlink({ environmentId, input: { threadId, ...issueKey } }));
    setPending(false);
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      linked ? gt("Could not link the issue") : gt("Could not unlink the issue"),
      errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt("The server refused it."),
    );
  };

  return { canLink, pending, setLinked };
}
