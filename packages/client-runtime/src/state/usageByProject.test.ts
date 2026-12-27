import {
  AuthDiagnosticsReadScope,
  EnvironmentId,
  USAGE_CONTRACT_VERSION,
} from "@t3tools/contracts";
import { mergeUsage } from "@t3tools/shared/usageMerge";
import { describe, expect, it } from "vite-plus/test";
import { expectedProjectUsage, projectUsageFixture } from "./usage.fixture.ts";
import { selectUsageByProject } from "./usageByProject.ts";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
function answer(host: string) {
  return { ...projectUsageFixture(host), isPending: false, isConnected: true, error: null };
}
const a = answer(local);
const b = answer(remote);

describe("usage by project", () => {
  const sum = (
    { projects, excluded }: ReturnType<typeof selectUsageByProject>,
    field: "totalTokens" | "records" | "costUsd",
  ) => [...projects, ...Object.values(excluded)].reduce((total, part) => total + part[field], 0);

  it("counts each host once and adds up to the headline total", () => {
    const environments = [a, b, { ...a, environmentId: EnvironmentId.make("z-mirror") }];
    const usage = selectUsageByProject(environments);
    const headline = mergeUsage(environments, USAGE_CONTRACT_VERSION);

    expect(usage.projects.map(({ ref }) => ref.environmentId)).toEqual([local, remote]);
    expect(usage.excluded.unattributed.totalTokens).toBe(expectedProjectUsage.unpricedTokens);
    for (const field of ["totalTokens", "records", "costUsd"] as const) {
      expect(sum(usage, field)).toBe(expectedProjectUsage[field]);
      expect(sum(usage, field)).toBe(headline[field]);
    }
    expect(selectUsageByProject([a, b])).toMatchObject({
      incomplete: false,
      failed: false,
      pending: false,
    });
  });

  it("counts a server without project detail as unavailable and says coverage is incomplete", () => {
    const { projectUsage: _, ...plain } = a.summary;
    const usage = selectUsageByProject([{ ...a, summary: plain }, b]);
    expect(usage.projects.map(({ ref }) => ref.environmentId)).toEqual([remote]);
    expect(usage.excluded.unavailable.totalTokens).toBe(40);
    expect(usage.incomplete).toBe(true);
  });

  it.each([
    ["offline", { isConnected: false }],
    ["denied", { session: { authenticated: true, permissions: [AuthDiagnosticsReadScope] } }],
  ])("leaves an %s environment's projects out and says so", (_name, change) => {
    const usage = selectUsageByProject([{ ...a, ...change }, b]);
    expect(usage.projects.map(({ ref }) => ref.environmentId)).toEqual([remote]);
    expect(usage.incomplete).toBe(true);
  });

  it("waits for environments that have not answered and reports the ones that failed", () => {
    const waiting = { ...a, summary: null, session: undefined, isPending: true };
    expect(selectUsageByProject([waiting, b])).toMatchObject({ pending: true, incomplete: false });
    expect(selectUsageByProject([{ ...a, summary: null, error: "failure" }, b])).toMatchObject({
      pending: false,
      failed: true,
    });
  });
});
