import { repairFeedLocation } from "@t3tools/client-runtime/bot-jobs";
import type { ApprovalDevice, EnvironmentId, FixLocation, FixOrigin } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";

export function ApprovalReceipt({ device }: { device: ApprovalDevice | undefined }) {
  const gt = useGT();
  if (!device) return null;
  return (
    <p aria-live="polite" className="text-xs text-foreground/80">
      {device === "desktop"
        ? gt("Approved on desktop")
        : device === "mobile"
          ? gt("Approved on mobile")
          : gt("Approved on tablet")}
    </p>
  );
}

// Refresh the existing feed for this proposal. A failed reply is never a reason to resubmit.
export function refreshApproval(
  environmentId: EnvironmentId,
  origin: FixOrigin,
  kind: "repair" | "checkout",
) {
  const input: FixLocation =
    origin.kind === "home"
      ? { kind: "home", id: origin.id }
      : origin.kind === "thread"
        ? { kind: "thread", threadId: origin.threadId }
        : { kind: "draft", draftId: origin.draftId };
  if (kind === "repair")
    appAtomRegistry.refresh(
      serverEnvironment.repairFeed({ environmentId, input: repairFeedLocation(input) }),
    );
  else appAtomRegistry.refresh(serverEnvironment.privateFixFeed({ environmentId, input }));
}
