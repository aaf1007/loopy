import { useAtomValue } from "@effect/atom-react";
import {
  teamJobActive,
  type BotSummary,
  type EnvironmentId,
  type TeamItem,
  type ProjectId,
  type ScopedThreadRef,
  type Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { toastManager } from "../ui/toast";
import { useAtomCommand } from "~/state/use-atom-command";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { activeTeam } from "./chatDock";
import { TeamRequestDialog } from "./TeamRequestDialog";

export function useStopTeam(environmentId: EnvironmentId, item: TeamItem | undefined) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const submit = useAtomCommand(serverEnvironment.botsTeamAction, { reportFailure: false });
  const id = item?.phase === "restricted" ? item.id : item?.request.id;
  async function stop(memberId?: string) {
    if (!id || pending) return;
    setPending(true);
    const result = await submit({
      environmentId,
      input: { action: "stop", id, ...(memberId && { memberId }) },
    });
    setPending(false);
    if (result._tag === "Failure")
      toastManager.add({ type: "error", title: gt("Could not stop subagent") });
  }
  return { pending, stop };
}

export function useTeamConversation({
  parent,
  lead,
  home,
  teammates,
  projectId,
  projectName,
  draft,
  busy,
}: {
  parent: ScopedThreadRef;
  lead: BotSummary | null;
  home: boolean;
  teammates: readonly Teammate[] | undefined;
  projectId: ProjectId | null;
  projectName: string | undefined;
  draft: boolean;
  busy: boolean;
}) {
  const { environmentId, threadId } = parent;
  const host = useEnvironment(environmentId);
  const allowed = useAtomValue(serverEnvironment.botsTeamAction.permissionAtom(environmentId));
  const enabled =
    allowed &&
    host?.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.botTeamRequests;
  const input =
    enabled && lead && (home || projectId)
      ? {
          leadId: lead.id,
          threadId: home ? null : threadId,
          ...(home &&
            host?.serverConfig?.environment.capabilities.botResearch && {
              includeResearch: true as const,
            }),
        }
      : null;
  const feed = useEnvironmentQuery(
    input ? serverEnvironment.botsTeamFeed({ environmentId, input }) : null,
  );
  const ready = !!(input && feed.isSuccess && !feed.error);
  const items = ready ? (feed.data ?? []) : [];
  const working = items.find((item) =>
    item.phase === "restricted" ? item.active : teamJobActive(item),
  );
  const { stop } = useStopTeam(environmentId, working);
  const members = lead?.enabled && ready ? activeTeam(teammates, lead.id) : [];
  const [open, setOpen] = useState<string | null>(null);
  const key =
    members.length && lead && !busy && !working
      ? JSON.stringify([
          environmentId,
          input,
          projectId,
          lead.workRevision ?? lead.revision,
          members.map((m) => [m.id, m.workRevision ?? m.revision]),
        ])
      : null;
  if (open && key !== open) setOpen(null);
  const ask = key ? () => setOpen(key) : undefined;
  return {
    items,
    stop: working && !busy ? stop : undefined,
    ask,
    button: members.length ? { ask } : undefined,
    dialog:
      open && key === open && lead ? (
        <TeamRequestDialog
          parent={parent}
          lead={lead}
          home={home}
          members={members}
          projectId={projectId}
          projectName={projectName}
          draft={draft}
          close={() => setOpen(null)}
        />
      ) : null,
  };
}
