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
import { currentTeamItems } from "@t3tools/client-runtime/bot-jobs";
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
  const items =
    ready && lead && input ? currentTeamItems(feed.data ?? [], input, lead, teammates) : [];
  const working = items.find((item) =>
    item.phase === "restricted" ? item.active : teamJobActive(item),
  );
  const { stop } = useStopTeam(environmentId, working);
  const members = lead?.enabled && ready ? activeTeam(teammates, lead.id) : [];
  const [open, setOpen] = useState<{ key: string; research: boolean } | null>(null);
  const canStart = lead?.enabled && ready && !busy && !working;
  const scope = canStart
    ? [environmentId, input, projectId, lead.workRevision ?? lead.revision]
    : null;
  const teamKey =
    scope && members.length
      ? JSON.stringify([scope, members.map((m) => [m.id, m.workRevision ?? m.revision])])
      : null;
  const researchKey = scope && input?.includeResearch ? JSON.stringify(scope) : null;
  const key = open?.research ? researchKey : teamKey;
  if (open && open.key !== key) setOpen(null);
  const ask = teamKey ? () => setOpen({ key: teamKey, research: false }) : undefined;
  const research = researchKey ? () => setOpen({ key: researchKey, research: true }) : undefined;
  return {
    items,
    stop: working && !busy ? stop : undefined,
    ask,
    research,
    button: members.length ? { ask } : undefined,
    dialog:
      open && key === open.key && lead ? (
        <TeamRequestDialog
          research={open.research}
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
