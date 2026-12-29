import * as DateTime from "effect/DateTime";

// A phone can have older time-zone rules than the host that actually runs the plan.
export function hostOffsets(timeZone: string, instants: ReadonlyArray<string | null | undefined>) {
  const offsets: Record<string, number> = {};
  for (const at of instants) {
    if (!at || offsets[at] !== undefined) continue;
    const local = DateTime.setZoneNamedUnsafe(DateTime.makeUnsafe(at), timeZone);
    offsets[at] = DateTime.zonedOffset(local);
  }
  return offsets;
}
