import { useAtomValue } from "@effect/atom-react";
import { homeTeamProgress } from "@t3tools/client-runtime/bot-jobs";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BellIcon, ChevronRightIcon, FolderClosedIcon, SettingsIcon } from "lucide-react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useHiddenThreadKeys, useQuietThreadShells } from "~/state/entities";
import { environmentAtomList, environmentIdsKey } from "~/state/environmentAtomList";
import { useEnvironments } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentsWithScope } from "~/state/session";
import { useUiStateStore } from "~/uiStateStore";
import { resolveSidebarRowActivity } from "../Sidebar.logic";
import { projectsLayoutDot } from "../sidebar/projectsLayout.logic";
import { useSidebar } from "../ui/sidebar";
import { AppMark } from "./AppMark";
import { openChatList, showAppCatalog, showMessengerSettings } from "./botPanel";

const botDirectories = environmentAtomList("messenger-activity", (environmentId) =>
  serverEnvironment.botsSubscribe({ environmentId, input: {} }),
);

function useDraftReviews() {
  const { environments } = useEnvironments();
  const supported = environments.filter(
    (host) =>
      host.entry.enabled &&
      host.connection.phase === "connected" &&
      host.serverConfig?.environment.capabilities.bots,
  );
  const allowed = useEnvironmentsWithScope(supported, AuthOrchestrationOperateScope);
  const hosts = supported.map((host) => host.environmentId).filter((id) => allowed.has(id));
  const directories = useAtomValue(botDirectories(environmentIdsKey(hosts)));
  const reviews = new Set<string>();
  let unsentHomes = 0;
  for (const [index, directory] of directories.entries()) {
    if (directory._tag !== "Success") continue;
    for (const bot of directory.value.bots) {
      if (!homeTeamProgress(bot)?.reviewDraft) continue;
      if (bot.homeThreadId) {
        reviews.add(scopedThreadKey(scopeThreadRef(hosts[index]!, bot.homeThreadId)));
      } else {
        unsentHomes++;
      }
    }
  }
  return { reviews, unsentHomes };
}

export function MessengerFooter({ openProjects }: { openProjects: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile, messenger } = useSidebar();
  const hidden = useHiddenThreadKeys();
  const threads = useQuietThreadShells().filter(
    (t) =>
      t.bot &&
      !t.bot.leadId &&
      !t.archivedAt &&
      !t.delegatedFrom &&
      !t.lineage.sideChat &&
      t.lineage.relationshipToParent !== "subagent" &&
      !hidden.has(scopedThreadKey(scopeThreadRef(t.environmentId, t.id))),
  );
  const { reviews, unsentHomes } = useDraftReviews();
  const waiting = useUiStateStore(
    (state) =>
      unsentHomes +
      threads.filter((t) => {
        const key = scopedThreadKey(scopeThreadRef(t.environmentId, t.id));
        if (reviews.has(key)) return true;
        const dot = projectsLayoutDot(
          resolveSidebarRowActivity(t, {
            localLastVisitedAt: state.threadLastVisitedAtById[key],
            wokeAt: null,
          }),
        );
        return dot === "attention" || dot === "failed";
      }).length,
  );
  const hasDraft = useComposerDraftStore((s) =>
    Object.values(s.draftThreadsByThreadKey).some(
      (d) => d.bot && !d.bot.home && !d.bot.leadId && !d.promotedTo,
    ),
  );
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <div className="messenger-footer" data-messenger="footer">
      {(hasDraft || threads.length > 0 || unsentHomes > 0) && (
        <button
          type="button"
          className="messenger-utility"
          aria-label={gt("Activity")}
          onClick={() => {
            close();
            openChatList("activity");
          }}
        >
          <BellIcon size={16} strokeWidth={1.65} />
          {gt("Activity")}
          {waiting > 0 && (
            <span className="ms-auto rounded-full bg-(--chat-tile) px-1.75 py-0.5 text-xs text-(--chat-orange)">
              {waiting}
            </span>
          )}
        </button>
      )}
      <button type="button" className="messenger-utility" onClick={openProjects}>
        <FolderClosedIcon size={16} strokeWidth={1.65} />
        {gt("Projects", { $context: "sidebar layout" })}
        <ChevronRightIcon size={13} strokeWidth={1.65} className="ms-auto" />
      </button>
      <div className="flex items-center gap-1.75">
        <button
          type="button"
          className="messenger-connect"
          onClick={() => {
            close();
            if (messenger) showAppCatalog();
            else void navigate({ to: "/settings/chat", hash: "bot-profiles" });
          }}
        >
          <span className="truncate">{gt("Connect apps")}</span>
          <span className="flex shrink-0 gap-1">
            <AppMark app="gmail" />
            <AppMark app="calendar" />
            <AppMark app="slack" />
          </span>
        </button>
        <button
          type="button"
          className="messenger-icon size-9.5 bg-(--chat-tile)"
          data-tour="settings"
          aria-label={gt("Settings")}
          onClick={() => {
            close();
            if (messenger) showMessengerSettings(true);
            else void navigate({ to: "/settings" });
          }}
        >
          <SettingsIcon size={18} strokeWidth={1.65} />
        </button>
      </div>
    </div>
  );
}
