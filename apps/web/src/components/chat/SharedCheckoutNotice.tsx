import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { sharedCheckout } from "@t3tools/client-runtime/state/worktrees";
import type { ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { GitBranchIcon } from "lucide-react";
import { useQuietThreadShells } from "~/state/entities";
import { ComposerBanner } from "./ComposerBanner";

export function SharedCheckoutNotice(props: {
  readonly project: EnvironmentProject;
  readonly threadId: ThreadId;
  readonly worktreePath: string | null;
}) {
  const gt = useGT();
  const peer = sharedCheckout({ ...props, threads: useQuietThreadShells() });
  if (!peer) return null;
  const message = peer.busy
    ? gt("Checkout in use by {thread}. Wait or use a new worktree.", { thread: peer.title })
    : gt("Shared checkout with {thread}", { thread: peer.title });
  return (
    <div className="pb-2" role="status">
      <ComposerBanner.Root detached variant="warning" density="comfortable">
        <ComposerBanner.Row>
          <ComposerBanner.Icon className="text-warning">
            <GitBranchIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content>
            <span className="line-clamp-2 wrap-anywhere">{message}</span>
          </ComposerBanner.Content>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </div>
  );
}
