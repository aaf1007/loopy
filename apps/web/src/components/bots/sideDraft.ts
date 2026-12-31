import {
  assignmentChatKey,
  AssignmentCheck,
  SideTurn,
  type AssignmentChat,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "~/hooks/useLocalStorage";

const Draft = Schema.NullOr(
  Schema.Struct({
    id: Schema.String.check(Schema.isUUID()),
    text: Schema.String.check(Schema.isMaxLength(1600)),
    turn: Schema.NullOr(SideTurn),
    check: Schema.optionalKey(AssignmentCheck),
  }),
);
export type Draft = typeof Draft.Type;

export function useSideDraft(environmentId: EnvironmentId, target: AssignmentChat) {
  const key = `loopy:side-draft:${JSON.stringify([environmentId, assignmentChatKey(target)])}`;
  return useLocalStorage(key, null, Draft);
}
