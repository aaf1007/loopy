import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { isCheckoutBusy } from "@t3tools/client-runtime/state/worktrees";
import { useGT } from "gt-react";
import { useQuietThreadShells } from "~/state/entities";

export function SharedCheckoutNotice(props: {
  readonly project: EnvironmentProject;
  readonly worktreePath: string | null;
}) {
  const gt = useGT();
  const threads = useQuietThreadShells();
  if (!isCheckoutBusy({ ...props, threads })) return null;
  return (
    <p role="status" className="pb-1 text-xs text-muted-foreground">
      {gt("Another thread is working in this checkout. Changes are shared.")}
    </p>
  );
}
