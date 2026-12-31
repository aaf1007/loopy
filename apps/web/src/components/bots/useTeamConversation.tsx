import { useAtomValue } from "@effect/atom-react";
import {
  teamJobActive,
  type BotSummary,
  type ProjectId,
  type ScopedThreadRef,
  type Teammate,
} from "@t3tools/contracts";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { activeTeam } from "./chatDock";
import { TeamRequestDialog } from "./TeamRequestDialog";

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
      ? { leadId: lead.id, threadId: home ? null : threadId }
      : null;
  const feed = useEnvironmentQuery(
    input ? serverEnvironment.botsTeamFeed({ environmentId, input }) : null,
  );
  const ready = !!(input && feed.isSuccess && !feed.error);
  const items = ready ? (feed.data ?? []) : [];
  const working = items.some((item) =>
    item.phase === "restricted" ? item.active : teamJobActive(item),
  );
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
