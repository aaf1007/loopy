import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { BotSummary } from "@t3tools/contracts";
import { useState } from "react";
import { MobileAgentChats } from "../home/MobileAgentChats";
import { useGT, useMessages } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { useConversationBarOverhang } from "./conversationBar";
import { ConversationName, useConversationProvider } from "./ConversationTitle";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useOpenThreadMenu } from "./useOpenThreadMenu";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
} from "./ThreadGitControls";

export function ThreadHeader(props: {
  readonly thread: EnvironmentThreadShell;
  /** The server has the thread; a draft or one still being created has no actions yet. */
  readonly threadExists: boolean;
  readonly threadCwd: string | null;
  readonly title: string;
  readonly bot: BotSummary | null;
  readonly projectChat?: {
    title: string;
    host: string | undefined;
    scratchRoot: string | undefined;
  } | null;
  readonly subtitle: string;
  /** What the thread is waiting on, such as a reconnect. */
  readonly status?: string | null;
  readonly gitControls: ThreadGitControlsProps;
  readonly onReturnToThread?: () => void;
  readonly draft?: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly onFind?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const goBack = useWorkspaceBackNavigation();
  const { toggleAuxiliaryPane, startNewTask } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = threadTerminalMenu(props.gitControls, m);
  const threadMenu = useOpenThreadMenu(props.thread, {
    exists: props.threadExists,
    workspacePath: props.threadCwd,
    onFind: props.onFind,
  });
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const actions: AppBarAction[] =
    props.threadCwd !== null
      ? [
          {
            accessibilityLabel: filesVisible ? gt("Close files") : gt("Open files"),
            icon: "folder",
            selected: filesVisible,
            disabled: !props.gitControls.canOpenFiles,
            separateBackground: false,
            onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
          },
        ]
      : [];
  const provider = useConversationProvider(props.thread);
  const title =
    props.bot && !props.draft && !props.thread.bot?.home && props.title !== props.bot.name
      ? `${props.bot.name} · ${props.title}`
      : props.title;
  const nameUnderBar = useConversationBarOverhang() > 0;
  const showName = nameUnderBar && !(props.draft && props.bot?.kind === "coding");
  const [switching, setSwitching] = useState<string | null>(null);
  const context = props.projectChat;
  const chatKey = JSON.stringify([props.thread.environmentId, props.thread.id, props.bot?.id]);
  const picker =
    context && props.bot
      ? {
          agent: props.bot,
          project: context.title,
          task: props.title,
          label: gt("Switch chats · {project} · {title}", {
            project: context.title,
            title: props.title,
          }),
          open: () => setSwitching(chatKey),
        }
      : null;
  const menu = threadMenu.menu;
  const commands =
    menu && picker && !nameUnderBar
      ? {
          ...menu,
          items: [{ id: "agent-chats", title: gt("Chats"), onPress: picker.open }, ...menu.items],
        }
      : menu;
  const menus = [gitMenu, terminalMenu, nameUnderBar ? null : commands].filter(
    (menu): menu is AppBarMenu => menu !== null,
  );

  return (
    <>
      <AppBar
        title={title}
        subtitle={props.status ?? props.subtitle}
        hidesTitle={nameUnderBar}
        onBackToList={goBack}
        onCompose={props.draft ? undefined : startNewTask}
        backInSplitView={
          props.onReturnToThread
            ? {
                accessibilityLabel: gt("Return to chat"),
                icon: "chevron.left",
                onPress: props.onReturnToThread,
              }
            : undefined
        }
        actions={actions}
        menus={menus}
        hideBottomBorder
      />
      {showName ? (
        <ConversationName
          picker={picker}
          provider={provider}
          bot={props.bot}
          name={props.bot && (props.draft || props.thread.bot?.home) ? props.bot.name : title}
          title={title}
          status={props.status ?? null}
          detail={props.subtitle}
          menu={threadMenu.menu}
        />
      ) : null}
      {threadMenu.sheet}
      {context && picker && switching === chatKey && (
        <MobileAgentChats
          bot={picker.agent}
          environmentId={props.thread.environmentId}
          host={context.host}
          scratchRoot={context.scratchRoot}
          current={props.thread.id}
          close={() => setSwitching(null)}
        />
      )}
    </>
  );
}
