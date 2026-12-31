import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { BotSummary, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Modal, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { repeatedProjectTitles } from "../../lib/repeatedProjectTitles";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { IconButton } from "../../components/ui/IconButton";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { SheetCloseButton } from "../../components/ui/SheetHeader";
import type { PendingNewTask } from "../../state/pending-new-tasks-model";
import {
  composerDraftsLoadedAtom,
  createNewTaskDraft,
  updateComposerDraftSettings,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { MobileBotAvatar } from "../threads/MobileBots";
import { agentProjectChats, type AgentHistory } from "./agentProjectChats";

export type MobileAgentHistory = AgentHistory & {
  onSelectThread: (thread: EnvironmentThreadShell) => void;
  onSelectPendingTask: (task: PendingNewTask) => void;
};

export function MobileAgentChats({
  environmentId,
  bot,
  host,
  scratchRoot,
  history,
  close,
}: {
  environmentId: EnvironmentId;
  bot: BotSummary;
  host: string | undefined;
  scratchRoot: string | undefined;
  history: MobileAgentHistory;
  close: () => void;
}) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const ready = useAtomValue(composerDraftsLoadedAtom);
  const opening = useRef(false);
  const [creating, setCreating] = useState(false);
  const { chats, projects } = agentProjectChats(history, environmentId, bot.id, scratchRoot);
  const hasChats = chats.length > 0 || !!bot.homeThreadId;
  const choose = bot.enabled && (creating || !hasChats);
  function start(projectId: ProjectId) {
    if (opening.current || !ready || !choose) return;
    opening.current = true;
    const draftId = createNewTaskDraft({ environmentId, projectId });
    updateComposerDraftSettings(draftId, {
      bot: { id: bot.id, home: false, connectorAccess: "none" },
      ...(bot.modelSelection && { modelSelection: bot.modelSelection }),
    });
    close();
    selectDetail({
      name: "Thread",
      params: { draft: { environmentId, projectId, draftId, title: bot.name } },
    });
  }
  const repeated = repeatedProjectTitles(projects);
  const rows: Array<{
    key: string;
    title: string;
    subtitle: string | null;
    workspaceRoot?: string;
    open: () => void;
  }> = choose
    ? projects.map((p) => ({
        key: p.id,
        title: p.title,
        subtitle: repeated.has(p.title) ? p.workspaceRoot : null,
        workspaceRoot: p.workspaceRoot,
        open: () => start(p.id),
      }))
    : chats.map(({ key, title, task, thread, project }) => ({
        key,
        title,
        subtitle: [
          task && (task.kind === "draft" ? gt("Draft") : gt("Unsent")),
          project.title,
          repeated.has(project.title) && project.workspaceRoot,
        ]
          .filter(Boolean)
          .join(" · "),
        open: () => {
          close();
          if (task) history.onSelectPendingTask(task);
          else history.onSelectThread(thread);
        },
      }));
  const home = bot.homeThreadId;
  if (!choose && home)
    rows.unshift({
      key: "home",
      title: gt("Home"),
      subtitle: bot.name,
      open: () => {
        close();
        selectDetail({ name: "Thread", params: { environmentId, threadId: home } });
      },
    });
  return (
    <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={close}>
      <SafeAreaProvider style={{ flex: 1 }}>
        <View
          className="flex-1 bg-sheet-solid"
          accessibilityViewIsModal
          onAccessibilityEscape={close}
        >
          <SafeAreaView style={{ flex: 1 }}>
            <View className="w-full max-w-2xl flex-1 self-center gap-3 px-4 py-4">
              <View className="flex-row items-center gap-3">
                {hasChats && choose && (
                  <IconButton
                    icon="chevron.left"
                    accessibilityLabel={gt("Back")}
                    fullTouchTarget
                    onPress={() => setCreating(false)}
                  />
                )}
                <MobileBotAvatar bot={bot} size={38} />
                <View className="min-w-0 flex-1">
                  <Text accessibilityRole="header" textRole="headline" numberOfLines={2}>
                    {bot.name}
                  </Text>
                  <Text textRole="footnote" className="text-foreground-muted">
                    {[choose ? gt("Choose project") : gt("Chats"), host]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>
                <SheetCloseButton onClose={close} />
              </View>
              {bot.enabled && !choose && (
                <Button
                  label={gt("New chat")}
                  icon="plus"
                  fullWidth
                  onPress={() => setCreating(true)}
                />
              )}
              {rows.length ? (
                // oxlint-disable-next-line t3code/require-registered-list-scroll -- The modal owns its inline header outside the navigation stack.
                <LegendList
                  key={choose ? "projects" : "chats"}
                  data={rows}
                  className="flex-1"
                  keyExtractor={(item) => item.key}
                  recycleItems
                  estimatedItemSize={choose ? 64 : 78}
                  renderItem={({ item }) => (
                    <NavigationRow
                      title={item.title}
                      subtitle={item.subtitle}
                      subtitleEllipsizeMode="middle"
                      subtitleNumberOfLines={1}
                      leading={
                        item.workspaceRoot ? (
                          <ProjectFavicon
                            environmentId={environmentId}
                            projectTitle={item.title}
                            workspaceRoot={item.workspaceRoot}
                            size={23}
                          />
                        ) : null
                      }
                      disabled={choose && !ready}
                      className="mb-2 rounded-2xl"
                      onPress={item.open}
                    />
                  )}
                />
              ) : (
                <Text className="text-foreground-muted">
                  {choose ? gt("No projects available") : gt("This bot is disabled.")}
                </Text>
              )}
            </View>
          </SafeAreaView>
        </View>
      </SafeAreaProvider>
    </Modal>
  );
}
