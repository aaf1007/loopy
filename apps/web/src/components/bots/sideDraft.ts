import { SideDraft } from "@t3tools/client-runtime/assignment-chat";
import { assignmentChatKey, type AssignmentChat, type EnvironmentId } from "@t3tools/contracts";
import { useLocalStorage } from "~/hooks/useLocalStorage";

export function useSideDraft(environmentId: EnvironmentId, target: AssignmentChat) {
  const key = `loopy:side-draft:${JSON.stringify([environmentId, assignmentChatKey(target)])}`;
  return useLocalStorage(key, null, SideDraft);
}
