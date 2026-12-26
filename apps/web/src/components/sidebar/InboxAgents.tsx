import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect } from "react";
import { UsersIcon } from "lucide-react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { threadFamilies } from "../../state/threads";
import { SidebarAgentRow, SidebarAgentToggle } from "./SidebarAgentRow";
import { FamilyReadStatus } from "./SidebarProjectsLayout";
import type { InboxActivity } from "./inboxActivity";
import { subagentSettleAction, subagentState } from "./projectsLayout.logic";

const expandedKeysSchema = Schema.Array(Schema.String);

export function useInboxAgentExpansion(profileId: string | null) {
  const [keys, setKeys] = useLocalStorage(
    "loopy:inbox:agents:" + (profileId ?? "all"),
    [],
    expandedKeysSchema,
  );
  return {
    expanded: new Set(keys),
    toggle: (key: string) =>
      setKeys((current) =>
        current.includes(key) ? current.filter((k) => k !== key) : [...current, key],
      ),
    collapseAll: () => setKeys([]),
  };
}

interface InboxAgentsProps {
  expansion: ReturnType<typeof useInboxAgentExpansion>;
  item: InboxActivity;
  activeKey: string | null;
  projects: ReadonlyMap<string, string>;
  environments: ReadonlyMap<EnvironmentId, string>;
  primary: EnvironmentId | null;
  onOpen: (ref: ScopedThreadRef) => void;
  onSettle: (ref: ScopedThreadRef) => void;
  onUnsettle: (ref: ScopedThreadRef) => void;
  servers: ReadonlyMap<EnvironmentId, unknown>;
}

export function InboxAgents(props: InboxAgentsProps) {
  const gt = useGT();
  const { item, activeKey } = props;
  const { thread, children, key, agents, runningChildren, worktrees } = item;
  const groupKey = "agents:" + key;
  const expanded = props.expansion.expanded.has(key);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retain trimmed shells only while this family is visible
  useEffect(() => {
    if (expanded && thread.source.subagentThreadCount)
      return threadFamilies.mount(appAtomRegistry, thread.environmentId, thread.id);
  }, [expanded, thread.environmentId, thread.id, thread.source.subagentThreadCount]);
  const label = [
    agents
      ? gt("{pending} of {total} running", { pending: runningChildren, total: agents })
      : gt("{count} settled", { count: children.length }),
    worktrees > 1 ? gt("{count} worktrees", { count: worktrees }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      className="@container/agents ms-2.5 mb-1 border-s border-sidebar-border ps-1"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <SidebarAgentToggle
        groupKey={groupKey}
        parentKey={key}
        expanded={expanded}
        label={label}
        indicator={
          runningChildren > 0 && agents <= 6 ? (
            <span aria-hidden className="hidden shrink-0 gap-0.5 @min-[15rem]/agents:flex">
              {Array.from({ length: agents }, (_, index) => (
                <span
                  key={index}
                  className={
                    index < runningChildren
                      ? "h-1 w-1.5 rounded-full bg-info-foreground"
                      : "h-1 w-1.5 rounded-full bg-sidebar-foreground/25"
                  }
                />
              ))}
            </span>
          ) : undefined
        }
        selected={children.some((c) => c.key === activeKey)}
        needsYou={item.needsYou}
        onToggle={() => props.expansion.toggle(key)}
      />
      {expanded &&
        children.map((child) => {
          const t = child.thread;
          const ref = scopeThreadRef(t.environmentId, t.id);
          const project = props.projects.get(`${t.environmentId}:${t.projectId}`);
          const state = child.needsYou ? "needsYou" : child.working ? "working" : subagentState(t);
          const branch = [
            t.environmentId !== props.primary ? props.environments.get(t.environmentId) : null,
            project,
            t.branch ?? t.worktreePath?.split(/[\\/]/).at(-1),
          ]
            .filter(Boolean)
            .join(" / ");
          const settle = props.servers.has(t.environmentId) ? subagentSettleAction(t) : null;
          const description = [
            t.title,
            branch,
            t.worktreePath,
            child.needsYou ? gt("Needs you") : child.working ? gt("Working") : null,
            child.shared.map((peer) => peer.title).join(", "),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <div key={child.key}>
              <SidebarAgentRow
                childKey={child.key}
                groupKey={groupKey}
                active={activeKey === child.key}
                title={t.title}
                branch={branch}
                state={state}
                description={description}
                provider={
                  child.shared.length > 0 ? (
                    <UsersIcon
                      aria-label={gt("Shared checkout")}
                      className="size-3 shrink-0 text-info-foreground"
                    />
                  ) : null
                }
                readOnly={isProviderNativeSubagentThread(t.source)}
                onOpen={() => props.onOpen(ref)}
                settleAction={
                  !settle || child.working
                    ? undefined
                    : {
                        settled: settle === "unsettle",
                        onSelect: () =>
                          settle === "settle" ? props.onSettle(ref) : props.onUnsettle(ref),
                      }
                }
              />
              {(child.children.length > 0 || child.unloaded) && (
                <InboxAgents {...props} item={child} />
              )}
            </div>
          );
        })}
      {expanded && item.unloaded && <FamilyReadStatus parent={thread} />}
    </div>
  );
}
