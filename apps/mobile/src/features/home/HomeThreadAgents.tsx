import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells, threadFamilies } from "../../state/threads";
import {
  type ThreadListV2ThreadListItem,
  resolveThreadListV2Status,
} from "../threads/threadListV2";
import { groupHomeAgents } from "./homeThreadList";
import { SelectableThreadRow } from "./SelectableThreadRow";
import { useThreadsSelecting } from "./thread-selection";

const agentsByParent = Atom.make((get) =>
  groupHomeAgents(get(environmentThreadShells.quietThreadShellsAtom)),
);
const agentsFor = Atom.family((key: string) => Atom.make((get) => get(agentsByParent).get(key)));

export function HomeConversation({
  item,
  showProjects,
  onSelect,
  children,
}: {
  readonly item: ThreadListV2ThreadListItem;
  readonly showProjects: boolean;
  readonly onSelect: (thread: EnvironmentThreadShell) => void;
  readonly children: ReactNode;
}) {
  const parent = item.item.thread;
  const conversation = (
    <>
      <SelectableThreadRow thread={parent}>{children}</SelectableThreadRow>
      <HomeThreadAgents key={item.key} parent={parent} onSelect={onSelect} />
    </>
  );
  if (!item.nested) return conversation;
  return (
    <View
      className={
        showProjects && parent.worktreePath
          ? "ml-8 border-l border-foreground/10"
          : "ml-4 border-l border-foreground/10"
      }
    >
      {conversation}
    </View>
  );
}

function HomeThreadAgents({
  parent,
  onSelect,
}: {
  readonly parent: EnvironmentThreadShell;
  readonly onSelect: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const selecting = useThreadsSelecting();
  const [expanded, setExpanded] = useState(false);
  const agents = useAtomValue(agentsFor(scopedThreadKey(parent.environmentId, parent.id))) ?? [];
  const count = Math.max(parent.source.subagentThreadCount ?? 0, agents.length);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Idle children are omitted from the initial snapshot and retained only while expanded.
  useEffect(() => {
    if (expanded) return threadFamilies.mount(appAtomRegistry, parent.environmentId, parent.id);
  }, [expanded, parent.environmentId, parent.id]);
  if (!count) return null;

  const rows = agents.map((thread) => {
    const status = resolveThreadListV2Status(thread);
    const working = status === "working" || status === "waiting";
    const label = working
      ? gt("Working")
      : status === "failed" || status === "limited"
        ? gt("Failed")
        : status !== "ready"
          ? gt("Needs your input")
          : thread.latestRun?.status === "interrupted" || thread.latestRun?.status === "cancelled"
            ? gt("Stopped")
            : gt("Done");
    return { thread, working, label };
  });
  const working = rows.filter((row) => row.working).length;
  return (
    <View
      className={cn(
        "ml-6 border-l border-foreground/10 pl-3 pr-4",
        // Subagents go with their parent, so they cannot be picked, or opened by a stray tap.
        selecting && "opacity-45",
      )}
      pointerEvents={selecting ? "none" : "auto"}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        className="min-h-11 flex-row items-center gap-2 active:bg-foreground/5"
      >
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
        <Text textRole="label" className="text-foreground-muted">
          {gt("{count, plural, one {{count} subagent} other {{count} subagents}}", { count })}
        </Text>
        {working > 0 ? (
          <Text textRole="label">
            {gt("Working")} · {working}
          </Text>
        ) : null}
      </Pressable>
      {expanded
        ? rows.map(({ thread, label }) => (
            <Pressable
              key={scopedThreadKey(thread.environmentId, thread.id)}
              accessibilityRole="button"
              onPress={() => onSelect(thread)}
              className="min-h-12 flex-row items-center gap-2 pl-4 active:bg-foreground/5"
            >
              <Text textRole="body" numberOfLines={2} className="flex-1">
                {thread.title}
              </Text>
              <Text textRole="caption" className="text-foreground-muted">
                {label}
              </Text>
            </Pressable>
          ))
        : null}
      {expanded && count > rows.length ? <FamilyLoadState parent={parent} /> : null}
    </View>
  );
}

function FamilyLoadState({ parent }: { readonly parent: EnvironmentThreadShell }) {
  const gt = useGT();
  const read = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(parent.environmentId, parent.id)),
  );
  if (read === "settled") return null;
  if (read === "pending")
    return (
      <Text textRole="label" className="py-2 text-foreground-muted">
        {gt("Loading…")}
      </Text>
    );
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-11 justify-center"
      onPress={() => threadFamilies.refresh(appAtomRegistry, parent.environmentId, parent.id)}
    >
      <Text textRole="label">{gt("Retry")}</Text>
    </Pressable>
  );
}
