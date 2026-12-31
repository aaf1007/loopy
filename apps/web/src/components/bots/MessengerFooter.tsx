import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BellIcon, ChevronRightIcon, FolderClosedIcon, SettingsIcon } from "lucide-react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useHiddenThreadKeys, useQuietThreadShells } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";
import { resolveSidebarRowActivity } from "../Sidebar.logic";
import { projectsLayoutDot } from "../sidebar/projectsLayout.logic";
import { useSidebar } from "../ui/sidebar";
import { AppMark } from "./AppMark";
import { openChatList, showAppCatalog, showMessengerSettings } from "./botPanel";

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
  const waiting = useUiStateStore(
    (state) =>
      threads.filter((t) => {
        const key = scopedThreadKey(scopeThreadRef(t.environmentId, t.id));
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
      {(hasDraft || threads.length > 0) && (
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
