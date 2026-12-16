import { useNavigation } from "@react-navigation/native";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { BotSummary, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { appAtomRegistry } from "../../state/atom-registry";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  createNewTaskDraft,
  newTaskComposerDraftsAtom,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { MobileBotAvatar, useMobileBots } from "../threads/MobileBots";

export function BotHomes({
  environmentId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly label?: string | undefined;
}) {
  const gt = useGT();
  const { data, supportsHome } = useMobileBots(environmentId);
  const bots = data?.bots.filter((bot) => bot.enabled && (bot.homeThreadId || supportsHome));
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const pending = useRef<{ id: string } | null>(null);
  if (!bots?.length) return null;
  const activeRoute = () => {
    const state = navigation.getState();
    return state?.routes[state.index];
  };
  const open = async (bot: BotSummary, attempt: { id: string }) => {
    const start = activeRoute();
    if (bot.homeThreadId) {
      selectDetail({ name: "Thread", params: { environmentId, threadId: bot.homeThreadId } });
      return;
    }
    const result = await openScratch({ environmentId, input: {} });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        Dialog.alert(
          gt("Could not open Home"),
          gt("This machine cannot start threads without a project."),
        );
      }
      return;
    }
    await waitForComposerDraftsLoaded();
    const route = activeRoute();
    if (pending.current !== attempt || route?.key !== start?.key || route?.params !== start?.params)
      return;
    const projectId = result.value.id;
    const drafts = appAtomRegistry.get(newTaskComposerDraftsAtom);
    const existing = Object.keys(drafts).find((key) => {
      const draft = drafts[key];
      return (
        draft?.project?.environmentId === environmentId &&
        draft.project.projectId === projectId &&
        draft.bot?.home &&
        draft.bot.id === bot.id
      );
    });
    const draftId = existing ?? createNewTaskDraft({ environmentId, projectId });
    if (!existing) {
      updateComposerDraftSettings(draftId, {
        bot: { id: bot.id, home: true },
        ...(bot.modelSelection ? { modelSelection: bot.modelSelection } : {}),
      });
    }
    selectDetail({
      name: "Thread",
      params: { draft: { environmentId, projectId, draftId, title: bot.name } },
    });
  };
  const launch = async (bot: BotSummary) => {
    if (pending.current?.id === bot.id) return;
    const attempt = { id: bot.id };
    pending.current = attempt;
    try {
      await open(bot, attempt);
    } catch {
      if (pending.current === attempt)
        Dialog.alert(gt("Could not open Home"), gt("Drafts could not be loaded."));
    }
    if (pending.current === attempt) pending.current = null;
  };
  return (
    <View className="w-full">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 18,
          paddingBottom: 6,
        }}
      >
        <Text textRole="label" className="font-t3-medium text-foreground-muted">
          {label ?? gt("Bots")}
        </Text>
        {bots.map((bot) => (
          <Pressable
            key={bot.id}
            className="min-h-11 max-w-48 flex-row items-center gap-2 rounded-xl px-1.5 active:bg-foreground/5"
            accessibilityRole="button"
            accessibilityLabel={gt("Open {name} at Home", { name: bot.name })}
            onPress={() => void launch(bot)}
          >
            <MobileBotAvatar bot={bot} size={27} />
            <Text textRole="footnote" numberOfLines={1} className="shrink font-t3-medium">
              {bot.name}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
