import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type BotCheckoutStatus,
  EnvironmentId,
  ProviderInstanceId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type CheckoutRuns, resolveRunCompletion } from "./checkoutRuns";

const environmentId = EnvironmentId.make("shop");
const id = ThreadId.make("worker");
const runId = RunId.make("worker-run");
const finished = (latest: RunId, instanceId = "devReplay") => ({
  environmentId,
  id,
  modelSelection: { instanceId: ProviderInstanceId.make(instanceId), model: "checkout" },
  latestRun: {
    runId: latest,
    status: "completed" as const,
    requestedAt: null,
    startedAt: null,
    completedAt: null,
    assistantMessageId: null,
  },
});
const reported = (status: BotCheckoutStatus, environment = environmentId): CheckoutRuns =>
  new Map([[scopedThreadKey(scopeThreadRef(environment, id)), { runId, status }]]);

describe("resolveRunCompletion", () => {
  it.each([
    [{ passed: 3 }, "done"],
    ["working", "working"],
    ["failed", "failed"],
    ["stale", "stale"],
    ["unavailable", "unavailable"],
    ["reproduced", "complete"],
    ["stopped", "complete"],
    ["interrupted", "complete"],
  ] as const)("reads a checkout reported as %j as %s", (status, completion) => {
    expect(resolveRunCompletion(finished(runId), reported(status))).toBe(completion);
  });

  it("claims only that the run ended when the host reports nothing for this worker", () => {
    expect(resolveRunCompletion(finished(runId), new Map())).toBe("complete");
    const elsewhere = reported({ passed: 3 }, EnvironmentId.make("other-host"));
    expect(resolveRunCompletion(finished(runId), elsewhere)).toBe("complete");
  });

  it("leaves a later turn, and any other thread, to its own result", () => {
    const later = RunId.make("later-run");
    expect(resolveRunCompletion(finished(later), reported({ passed: 3 }))).toBe("complete");
    expect(resolveRunCompletion(finished(later, "codex"), reported("failed"))).toBe("done");
    expect(resolveRunCompletion(finished(runId, "codex"), new Map())).toBe("done");
  });
});
