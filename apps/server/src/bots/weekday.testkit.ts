import type { WeekdayBrief, WeekdayPlan } from "@t3tools/contracts";

export const plan: WeekdayPlan = {
  id: "a539f232-6ccf-449e-9b88-b6b498377a44",
  revision: 1,
  timeZone: "America/Los_Angeles",
  hour: 8,
  projectIds: [],
  sources: [{ kind: "mail", key: "mail-1", revision: 1 }],
  googleVersion: "one",
  state: "active",
  nextAt: "2026-12-31T16:00:00.000Z",
  version: "5c9f2b7d-912e-42f0-b535-601ea764e30c",
};
export const weekday: WeekdayBrief = { plan, receipt: null };
