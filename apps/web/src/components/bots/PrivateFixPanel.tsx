import type { BotSummary, ScopedThreadRef, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { DraftId } from "~/composerDraftStore";
import { MorningPlan } from "./MorningPlan";
import { FixRequest } from "./FixRequest";
import { requestFix, type usePrivateFix } from "./usePrivateFix";
import { Button } from "../ui/button";

export function PrivateFixPanel({
  state,
  onShowCheckout,
  thread,
  draftId,
  home,
  projectId,
  selection,
}: {
  state: ReturnType<typeof usePrivateFix>;
  onShowCheckout: (jobId: string) => void;
  thread: ScopedThreadRef;
  draftId: DraftId | null;
  home: BotSummary | null;
  projectId: ProjectId | null;
  selection: string | undefined;
}) {
  const gt = useGT();
  const reconnect =
    state.unavailable || state.failed ? (
      <div role="status" className="my-2 flex min-w-0 items-center gap-2 text-sm">
        <span>{gt("Reconnect to this host to check the request.")}</span>
        {state.available && (
          <Button variant="ghost" size="xs" onClick={state.refresh}>
            {gt("Retry")}
          </Button>
        )}
      </div>
    ) : null;
  if (!state.requested) return reconnect;
  return (
    <section
      aria-label={gt("Private checkout")}
      className="@container my-2 min-w-0 text-sm"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          requestFix(null);
        }
      }}
    >
      <div className="grid min-w-0 gap-3 rounded-2xl border bg-card p-3">
        {reconnect}
        {state.morning ? (
          <MorningPlan
            canPropose={state.ready}
            thread={thread}
            home={home}
            projectId={projectId}
            results={state.results}
            onShowCheckout={onShowCheckout}
          />
        ) : (
          <FixRequest
            canPropose={state.ready}
            thread={thread}
            draftId={draftId}
            home={home}
            projectId={projectId}
            selection={selection}
          />
        )}
      </div>
    </section>
  );
}
