import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { BotService } from "../../../bots/BotService.ts";
import { McpInvocationContext } from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readThread } from "../../threadAccess.ts";
import { BotToolkit } from "./tools.ts";

const caller = Effect.gen(function* () {
  const scope = yield* McpInvocationContext;
  if (!scope.thread?.bot || scope.thread.subagent || scope.client) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This tool requires a bot conversation.",
    });
  }
  const { projection } = yield* readThread();
  return { bots: yield* BotService, thread: projection.thread };
});

export const layer = McpToolAccess.toLayer(BotToolkit, {
  bot_tools: McpToolAccess.readsAsCaller(() =>
    caller.pipe(Effect.flatMap(({ bots, thread }) => bots.tools(thread))),
  ),
  bot_call_tool: McpToolAccess.actsAsCaller((input) =>
    caller.pipe(Effect.flatMap(({ bots, thread }) => bots.call(thread, input))),
  ),
  bot_suggest_memory: McpToolAccess.actsAsCaller((input) =>
    caller.pipe(Effect.flatMap(({ bots, thread }) => bots.suggest(thread, input))),
  ),
});
