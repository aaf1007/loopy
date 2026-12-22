import { useAtomValue } from "@effect/atom-react";
import {
  deriveLatestContextWindowSnapshot,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { canSnooze, effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";

import type { AppBarMenu } from "../../components/ui/AppBar.types";
import * as Dialog from "../../components/ui/Dialog";
import { useNowAfter, useNowMinuteMs } from "../../lib/clock";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { uuidv4 } from "../../lib/uuid";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { useThreadListActions } from "../home/useThreadListActions";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { openThreadMenuItems, type OpenThreadMenuAction } from "./openThreadMenu";
import {
  resolveThreadListV2SnoozeGateExpiryMs,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
} from "./threadListV2";
import { canTurnThreadIntoProject, turnThreadIntoProject } from "./turnThreadIntoProject";
import { useCanShareWithGuest } from "./useCanShareWithGuest";

/**
 * What an open thread's list row offers, for its own header; null until the server has the thread.
 * `sheet` is the custom snooze picker and has to be rendered beside the menu.
 */
export function useOpenThreadMenu(
  thread: EnvironmentThreadShell,
  options: {
    readonly exists: boolean;
    readonly workspacePath: string | null;
    /** Left out when the server cannot search a thread. */
    readonly onFind?: () => void;
  },
): { readonly menu: AppBarMenu | null; readonly sheet: ReactNode } {
  const { exists, workspacePath, onFind } = options;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const goBack = useWorkspaceBackNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const threadRef = { environmentId: thread.environmentId, threadId: thread.id };
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const canShareWithGuest = useCanShareWithGuest(thread.environmentId);
  const environments = useAtomValue(threadListEnvironmentsAtom);
  const markUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const actions = useThreadListActions(() => {
    // A sheet opened over the thread since then keeps its place.
    if (navigation.isFocused()) goBack();
  });
  const [customSnoozeThreadId, setCustomSnoozeThreadId] = useState<string | null>(null);

  const configLoaded = environments.snoozeEnvironmentIds.has(thread.environmentId);
  const presetSettings = environments.snoozePresetsByEnvironmentId.get(thread.environmentId);
  // The queued-turn grace window is the gate's only timed edge; it is inclusive, so wake past it.
  const gateExpiryMs = resolveThreadListV2SnoozeGateExpiryMs(thread, {
    now: thread.latestUserMessageAt ?? "",
  });
  const gateNowMs = useNowAfter(gateExpiryMs === null ? null : gateExpiryMs + 1);
  const now = new Date(Math.max(useNowMinuteMs(), gateNowMs)).toISOString();
  const snoozePresets = resolveThreadListV2SnoozePresets(
    { secondary: "snooze", now, presets: presetSettings },
    m,
  );

  const projection = useQuietThreadStructure(exists ? threadRef : null)?.projection ?? null;
  const providerThread = projection?.providerThreads.find(
    (candidate) => candidate.id === projection.thread.activeProviderThreadId,
  );
  const contextWindow =
    projection === null
      ? null
      : deriveLatestContextWindowSnapshot(
          projection.visibleTurnItems,
          latestProviderTurnTokenUsage(projection.providerTurns, projection, providerThread),
          providerThread,
        );

  const select = (action: OpenThreadMenuAction) => {
    switch (action) {
      case "find":
        onFind?.();
        return;
      case "new-thread-on-branch":
        selectDetail({
          name: "Thread",
          params: {
            draft: {
              requestId: uuidv4(),
              environmentId: String(thread.environmentId),
              projectId: String(thread.projectId),
              branch: thread.branch,
              worktreePath: thread.worktreePath,
              reuseCheckout: Boolean(thread.worktreePath),
            },
          },
        });
        return;
      case "pin":
        void actions.pinThread(thread);
        return;
      case "unpin":
        void actions.unpinThread(thread);
        return;
      case "settle":
        void actions.settleThread(thread);
        return;
      case "unsettle":
        void actions.unsettleThread(thread);
        return;
      case "unsnooze":
        void actions.unsnoozeThread(thread);
        return;
      case "rename":
        actions.renameThread(thread);
        return;
      case "regenerate-title":
        void actions.regenerateThreadTitle(thread);
        return;
      case "mark-unread":
        void markUnread({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
        return;
      case "share-guest":
        navigation.navigate("ThreadGuestShare", threadRef);
        return;
      case "turn-into-project":
        void turnThreadIntoProject(thread);
        return;
      case "auto-settle:enabled":
      case "auto-settle:disabled":
        void actions.setThreadAutoSettle(thread, action === "auto-settle:enabled");
        return;
      case "copy-path":
        if (workspacePath !== null) copyTextWithHaptic(workspacePath);
        return;
      case "copy-branch":
        if (thread.branch) copyTextWithHaptic(thread.branch);
        return;
      case "copy-thread": {
        const target = threadChipCopyTarget(threadRef, thread.title, undefined, m);
        void copyThreadReference(target).then((didCopy) => {
          if (!didCopy) Dialog.alert(target.failureTitle, gt("Try copying this thread again."));
        });
        return;
      }
      case "copy-thread-id":
        copyTextWithHaptic(thread.id, { target: "thread-id" });
        return;
      case "archive":
        void actions.archiveThread(thread);
        return;
      case "delete":
        actions.confirmDeleteThread(thread);
        return;
      case "snooze:custom":
        setCustomSnoozeThreadId(thread.id);
        return;
      default: {
        const selection = resolveThreadListV2SnoozeMenuSelection({
          event: action,
          displayedPresets: snoozePresets,
          // oxlint-disable-next-line react/purity -- runs in an event handler (oxc#27309)
          now: new Date(),
          presets: presetSettings,
        });
        if (selection._tag === "selected") {
          void actions.snoozeThread(thread, selection.preset.snoozedUntil);
        } else {
          Dialog.alert(
            gt("Could not snooze thread"),
            gt("That snooze time has passed. Choose another time."),
          );
        }
      }
    }
  };

  if (!exists) return { menu: null, sheet: null };
  return {
    menu: {
      title: gt("Thread actions"),
      icon: "ellipsis",
      separateBackground: false,
      items: openThreadMenuItems(
        {
          thread,
          canOperate,
          canFind: onFind !== undefined,
          configLoaded,
          autoSettleOptOutSupported: environments.autoSettleOptOutEnvironmentIds.has(
            thread.environmentId,
          ),
          canShareWithGuest,
          canTurnIntoProject: canTurnThreadIntoProject(thread),
          snoozed: effectiveSnoozed(thread, { now }),
          canSnoozeNow: canSnooze(thread, { now }),
          snoozePresets,
          workspacePath,
          contextWindow,
        },
        select,
        m,
      ),
    },
    sheet:
      customSnoozeThreadId === thread.id ? (
        <CustomSnoozeSheet
          onClose={() => setCustomSnoozeThreadId(null)}
          onSnooze={(snoozedUntil) => void actions.snoozeThread(thread, snoozedUntil)}
        />
      ) : null,
  };
}
