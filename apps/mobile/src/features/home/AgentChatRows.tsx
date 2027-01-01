import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { resolveThreadListV2Status } from "../threads/threadListV2";
import type { AgentChat } from "./agentProjectChats";

export function AgentChatRows(props: {
  agentName: string;
  chats: readonly AgentChat[];
  repeated: ReadonlySet<string>;
  current: string | null;
  open: (chat: AgentChat) => void;
  hasHome: boolean;
  showAll: () => void;
  start: (() => void) | undefined;
}) {
  const gt = useGT();
  const visible = props.chats.slice(0, 5);
  const selected = props.chats.find(
    (c) => c.thread && scopedThreadKey(c.thread.environmentId, c.thread.id) === props.current,
  );
  if (selected && !visible.includes(selected)) visible.push(selected);
  return (
    <View className="ml-7 gap-0.5 border-l border-foreground/10 pl-2">
      {visible.map((chat) => {
        const status = chat.thread ? resolveThreadListV2Status(chat.thread) : "ready";
        const active = chat === selected;
        const project = chat.project;
        const name = props.repeated.has(project.title) ? project.workspaceRoot : project.title;
        const title = chat.title || gt("New chat");
        const state = chat.task
          ? chat.task.kind === "draft"
            ? gt("Draft")
            : gt("Unsent")
          : status === "working"
            ? gt("Working")
            : status === "failed" || status === "limited"
              ? gt("Failed")
              : status === "ready" || status === "waiting"
                ? null
                : gt("Needs your input");
        return (
          <Pressable
            key={chat.key}
            accessibilityRole="button"
            accessibilityLabel={[title, name, state].filter(Boolean).join(", ")}
            accessibilityState={{ selected: active }}
            onPress={() => props.open(chat)}
            className={cn(
              "min-h-[44px] android:min-h-[48px] flex-row items-center gap-2.5 rounded-xl px-2.5 py-1.5 active:bg-foreground/10",
              active && "bg-foreground/10",
            )}
          >
            {chat.task?.kind === "draft" ? (
              <SymbolView name="pencil" size={14} tintColorClassName="accent-icon-muted" />
            ) : state ? (
              <View
                className={cn(
                  "mx-1 size-1.5 rounded-full",
                  status === "working" ? "bg-adaptive-sky-600-400" : "bg-warning-foreground",
                )}
              />
            ) : (
              <SymbolView name="bubble.left" size={14} tintColorClassName="accent-icon-muted" />
            )}
            <Text textRole="body" className="flex-1" numberOfLines={2}>
              {title}
            </Text>
            <Text
              textRole="footnote"
              className="max-w-[40%] text-foreground-muted"
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {name}
            </Text>
          </Pressable>
        );
      })}
      {(props.chats.length > visible.length || props.hasHome) && (
        <Pressable
          accessibilityRole="button"
          className="min-h-[44px] android:min-h-[48px] justify-center px-2.5 active:bg-foreground/5"
          onPress={props.showAll}
        >
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("Show more")}
          </Text>
        </Pressable>
      )}
      {props.start && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("New chat with {name}", { name: props.agentName })}
          className="min-h-[44px] android:min-h-[48px] flex-row items-center gap-2.5 rounded-xl px-2.5 active:bg-foreground/5"
          onPress={props.start}
        >
          <SymbolView name="plus" size={14} tintColorClassName="accent-icon-muted" />
          <Text textRole="body" className="text-foreground-muted">
            {gt("New chat")}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
