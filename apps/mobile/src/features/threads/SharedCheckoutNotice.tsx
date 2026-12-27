import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { sharedCheckout } from "@t3tools/client-runtime/state/worktrees";
import type { ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { useNavigationThreadShells } from "../../state/entities";

export function SharedCheckoutNotice(props: {
  readonly project: EnvironmentProject;
  readonly threadId?: ThreadId;
  readonly worktreePath: string | null;
}) {
  const gt = useGT();
  const peer = sharedCheckout({ ...props, threads: useNavigationThreadShells() });
  if (!peer) return null;
  return (
    <Text
      accessibilityRole="alert"
      textRole="footnote"
      numberOfLines={2}
      className="mb-2 rounded-xl border border-warning-border bg-warning px-3 py-2 text-warning-foreground"
    >
      {peer.busy
        ? gt("Checkout in use by {thread}. Wait or use a new worktree.", { thread: peer.title })
        : gt("Shared checkout with {thread}", { thread: peer.title })}
    </Text>
  );
}
