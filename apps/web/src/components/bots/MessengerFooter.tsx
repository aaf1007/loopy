import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { BellIcon, ChevronRightIcon, FolderClosedIcon, PlugIcon, SettingsIcon } from "lucide-react";
import { SidebarFooter, SidebarMenuButton, useSidebar } from "../ui/sidebar";

export function MessengerFooter({
  openProjects,
  openActivity,
}: {
  openProjects: () => void;
  openActivity: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  function settings(connections: boolean) {
    if (isMobile) setOpenMobile(false);
    if (connections) void navigate({ to: "/settings/chat", hash: "bot-profiles" });
    else void navigate({ to: "/settings" });
  }
  return (
    <SidebarFooter>
      <div className="grid gap-0.5 border-t border-sidebar-border/70 pt-2">
        <SidebarMenuButton onClick={openActivity}>
          <BellIcon />
          {gt("Needs your attention")}
        </SidebarMenuButton>
        <SidebarMenuButton onClick={openProjects}>
          <FolderClosedIcon />
          {gt("Projects", { $context: "sidebar layout" })}
          <ChevronRightIcon className="ms-auto" />
        </SidebarMenuButton>
        <div className="flex items-center gap-1">
          <SidebarMenuButton onClick={() => settings(true)}>
            <PlugIcon />
            {gt("Connect apps")}
          </SidebarMenuButton>
          <SidebarMenuButton
            size="icon"
            aria-label={gt("Settings")}
            data-tour="settings"
            onClick={() => settings(false)}
          >
            <SettingsIcon />
          </SidebarMenuButton>
        </div>
      </div>
    </SidebarFooter>
  );
}
