import {
  isCodingAgent,
  type BotDirectory,
  type BotSummary,
  type EnvironmentId,
  type Teammate,
} from "@t3tools/contracts";
import { weekdayTime } from "@t3tools/client-runtime/bot-jobs";
import { useGT } from "gt-react";
import {
  AlarmClockIcon,
  ChevronRightIcon,
  NotebookTextIcon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import { type Ref, useState } from "react";
import { useComposerHandleContext } from "~/composerHandleContext";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Dialog } from "../ui/dialog";
import { GoogleAccess } from "./GoogleAccess";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ChatRow, useAgentChats, useNavigateAgentChat } from "./AgentChats";
import { BotAvatar } from "./BotAvatar";
import { BotMemory } from "./BotMemory";
import { ProfileEmpty } from "./ProfileEmpty";
import { MessengerSwitch } from "./MessengerSwitch";
import { openBotPanel, openBrief, showAppCatalog } from "./botPanel";
import { closeChatPanel, onPanelEscape, showChatPanel, type TeamChat } from "./chatDock";
import { googleSourcesFor, useBriefAccess } from "./useBriefAccess";
import { useConnectorIssue } from "./useConnectorIssue";
import { useBotWrite } from "./useBots";
import { useCanWeekday, useWeekday } from "./useWeekday";
import { useCanFix } from "./usePrivateFix";

type Section = "details" | "memory" | "apps";

function WeekdayStatus({ environmentId, botId }: { environmentId: EnvironmentId; botId: string }) {
  const gt = useGT();
  const { data, error } = useWeekday(environmentId, botId);
  if (error) return gt("Unavailable");
  if (!data) return gt("Checking…");
  const plan = data.brief?.plan;
  if (!plan) return gt("Off");
  if (plan.state === "paused") return gt("Paused");
  if (plan.state === "blocked") return gt("Review access");
  return gt("Weekdays at {time}", { time: weekdayTime(plan.hour) });
}

function MorningStatus({ environmentId, botId }: { environmentId: EnvironmentId; botId: string }) {
  const gt = useGT();
  const available = useCanFix(environmentId);
  const morning = useEnvironmentQuery(
    available
      ? serverEnvironment.morningReview({ environmentId, input: { kind: "home", id: botId } })
      : null,
  );
  if (!available) return gt("Off");
  if (morning.error) return gt("Unavailable");
  if (!morning.isSuccess) return gt("Checking…");
  const plan = morning.data?.restricted ?? morning.data?.plan;
  if (plan?.owner.kind !== "home" || plan.owner.id !== botId) return gt("Off");
  if (plan.state === "paused") return gt("Paused");
  if (morning.data?.restricted || plan.state === "review") return gt("Needs approval");
  return plan.state === "active" ? gt("Active") : gt("Off");
}

export function ChatProfile({
  conversation,
  section,
  overlay,
  close,
  lead,
  members,
  connectors,
}: {
  conversation: TeamChat;
  section: Section;
  overlay: boolean;
  close: Ref<HTMLButtonElement>;
  lead: BotSummary;
  members: readonly Teammate[];
  connectors: BotDirectory["connectors"];
}) {
  const gt = useGT();
  const composer = useComposerHandleContext();
  const select = (section: Section) =>
    showChatPanel(conversation.ref, { kind: "profile", leadId: lead.id, section });
  const { ref, projectId, draft } = conversation;
  const { environmentId, threadId } = ref;
  const weekday = useCanWeekday(environmentId);
  const caps = useEnvironment(environmentId)?.serverConfig?.environment.capabilities;
  const query = useEnvironmentQuery(
    serverEnvironment.botsGet({ environmentId, input: { id: lead.id } }),
  );
  const profile =
    query.isSuccess &&
    !query.error &&
    query.data?.id === lead.id &&
    !query.data.membership &&
    query.data.enabled
      ? query.data
      : null;
  const write = useBotWrite(environmentId);
  const coding = isCodingAgent(lead);
  const chatsFor = useAgentChats(environmentId);
  const chats = chatsFor(lead);
  const navigate = useNavigateAgentChat();
  const target = {
    environmentId,
    botId: lead.id,
    ...(projectId && { projectId }),
    ...(!draft && { threadId }),
  };
  const edit = () => openBotPanel(target);
  const memory = gt("Memory", { $context: "saved bot notes" });
  const tabs = { details: gt("Details"), memory, apps: gt("Apps") };
  const connectorIssue = useConnectorIssue(ref, lead);
  const grants =
    profile?.grants.flatMap((grant) => {
      const item = connectors.find((app) => app.id === grant.id && app.revision === grant.revision);
      return item ? [{ name: item.name, ...grant }] : [];
    }) ?? [];
  const [reviewKey, review] = useState<string | null>(null);
  const { access, sourceError, scoped, canUseApps, host, google, canReviewMail } = useBriefAccess(
    environmentId,
    "profile",
  );
  const googleSources = googleSourcesFor(access, lead.id);
  const activeSource = googleSources.find((source) => source.key === reviewKey);
  const checking = scoped && canUseApps && !access && !sourceError;
  const unavailable = sourceError || access?.google?.unavailable;
  const count = profile?.notes.filter(
    (note) => note.status === "active" && (!note.projectId || note.projectId === projectId),
  ).length;
  const controls = () => {
    closeChatPanel();
    composer?.current?.showControls();
  };
  const provider = (
    <>
      <Settings2Icon size={16} />
      <span className="flex-1">{gt("Provider")}</span>
      <span className="max-w-1/2 truncate text-(--chat-sub)">
        {lead.modelSelection?.model ?? gt("Default model")}
      </span>
      <ChevronRightIcon size={14} />
    </>
  );
  const details = [
    { icon: NotebookTextIcon, label: memory, value: count, click: () => select("memory") },
    {
      icon: PlugIcon,
      label: gt("Connected apps"),
      value:
        checking || unavailable
          ? undefined
          : (connectorIssue ? 0 : grants.length) +
            googleSources.filter((item) => !item.denied).length,
      click: () => select("apps"),
    },
  ];
  return (
    <aside
      data-chat-panel="profile"
      data-overlay={overlay || undefined}
      aria-label={gt("{name} details", { name: lead.name })}
      onKeyDown={onPanelEscape}
    >
      <div className="messenger-panel-bar justify-between">
        <button
          type="button"
          className="messenger-icon"
          onClick={edit}
          aria-label={gt("Edit profile")}
        >
          <PencilIcon size={16} />
        </button>
        <button
          type="button"
          ref={close}
          className="messenger-icon"
          onClick={closeChatPanel}
          aria-label={gt("Close profile")}
        >
          <XIcon size={17} />
        </button>
      </div>
      <div className="profile-body min-h-0 flex-1 overflow-y-auto overscroll-contain ps-4.5 pb-5.75 wrap-anywhere">
        <div className="flex flex-col items-center gap-1 pt-0.5 pb-4.5 text-center">
          <BotAvatar avatar={lead} size={55} />
          <h2 className="mt-2.25" dir="auto">
            {lead.name}
          </h2>
          <div className="messenger-note">{coding ? gt("Coding agent") : gt("Bot")}</div>
        </div>
        <div className="messenger-segments">
          {(["details", "memory", "apps"] as const).map((id) => (
            <button key={id} type="button" aria-pressed={section === id} onClick={() => select(id)}>
              {tabs[id]}
            </button>
          ))}
        </div>
        <div className="mt-5.25 flex flex-col gap-3">
          {!profile ? (
            <p role="status" className="messenger-note">
              {query.error || query.isSuccess ? gt("Bot unavailable") : gt("Loading…")}
            </p>
          ) : section === "memory" ? (
            <BotMemory target={target} document={profile} conversation={conversation} />
          ) : section === "apps" ? (
            <>
              <p className="messenger-note">
                {gt(
                  "Only these apps are available to {name}. Review exactly what each one can do.",
                  { name: lead.name },
                )}
              </p>
              {googleSources.map((source) => (
                <button
                  type="button"
                  disabled={!google}
                  key={source.key}
                  className="profile-card flex w-full items-center gap-2 text-start enabled:cursor-pointer enabled:hover:bg-(--chat-hover)"
                  onClick={() => review(source.key)}
                >
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <strong>{source.label}</strong>
                    <span className="messenger-note block">
                      {source.account} ·{" "}
                      {source.denied
                        ? gt("Access denied")
                        : canReviewMail && source.canWrite
                          ? gt("Read · Ask before writing")
                          : gt("Read only")}
                    </span>
                  </span>
                  {google && <ChevronRightIcon size={15} />}
                </button>
              ))}
              {activeSource && google && host && (
                <Dialog
                  open
                  onOpenChange={(open) => {
                    if (!open) review(null);
                  }}
                >
                  <GoogleAccess
                    key={JSON.stringify([environmentId, lead.id, lead.revision, activeSource.key])}
                    bot={lead}
                    environmentId={environmentId}
                    host={host.label}
                    kind={activeSource.kind}
                    access={access}
                    failed={sourceError}
                    back={() => review(null)}
                  />
                </Dialog>
              )}
              {(checking || unavailable) && (
                <p className="messenger-note" role="status">
                  {checking
                    ? gt("Checking…")
                    : gt("Saved Google access could not be read. Check access and connect again.")}
                </p>
              )}
              {!!grants.length && connectorIssue && (
                <p className="messenger-note" role="status">
                  {connectorIssue}
                </p>
              )}
              {grants.map((grant) => (
                <div className="profile-card" key={grant.id}>
                  <strong>{grant.name}</strong>
                  <div className="messenger-note">{grant.tools.join(", ")}</div>
                </div>
              ))}
              {grants.length < profile.grants.length && (
                <p className="messenger-note">{gt("Review connector access")}</p>
              )}
              {!checking && !unavailable && !googleSources.length && !profile.grants.length && (
                <ProfileEmpty
                  icon={PlugIcon}
                  title={gt("No apps connected")}
                  description={
                    coding
                      ? gt("Choose an account and what this agent can do.")
                      : gt("Choose an account and what this bot can do.")
                  }
                />
              )}
              <button type="button" className="profile-action" onClick={showAppCatalog}>
                <PlusIcon size={16} />
                {profile.grants.length ? gt("Review connector access") : gt("Connect apps")}
              </button>
            </>
          ) : (
            <>
              {caps?.botTeams && (
                <button
                  type="button"
                  className="messenger-list-item profile-team bg-(--chat-tile)"
                  onClick={() => showChatPanel(ref, { kind: "team", leadId: lead.id })}
                >
                  {members.length > 0 && (
                    <span className="flex -space-x-0.5">
                      {members.slice(0, 3).map((member) => (
                        <BotAvatar avatar={member} key={member.id} size={20} />
                      ))}
                    </span>
                  )}
                  <span className="flex-1">
                    {members.length ? (
                      <>
                        {gt("Team")} · {members.length}
                      </>
                    ) : (
                      gt("Create a team")
                    )}
                  </span>
                  <ChevronRightIcon size={15} />
                </button>
              )}
              <p
                className="profile-instructions text-sm whitespace-pre-wrap text-(--chat-sub)"
                dir="auto"
              >
                {profile.soul}
              </p>
              <button type="button" className="profile-action" onClick={edit}>
                <PencilIcon size={14} />
                {gt("Edit profile")}
              </button>
              {coding && caps?.botDelegationPolicy && (
                <div className="profile-card">
                  <MessengerSwitch
                    label={gt("Automatic delegation")}
                    detail={gt("Start subagents for parallel work or a fresh review.")}
                    checked={lead.autoDelegate !== false}
                    disabled={write.saving}
                    change={(automatic) =>
                      void write.save({
                        type: "delegation",
                        id: lead.id,
                        revision: lead.revision,
                        automatic,
                      })
                    }
                  />
                  {write.error && (
                    <p role="alert" className="messenger-note">
                      {write.error}
                    </p>
                  )}
                </div>
              )}
              {coding && (
                <div>
                  <h3>{gt("Project chats")}</h3>
                  <div className="profile-card">
                    {chats.map((chat) => (
                      <ChatRow
                        key={chat.ref.threadId}
                        chat={chat}
                        active={threadId === chat.ref.threadId}
                        open={(item) => void navigate(item)}
                      />
                    ))}
                    <button
                      type="button"
                      className="messenger-list-item"
                      onClick={() => openBotPanel({ environmentId, newChatFor: lead.id })}
                    >
                      <PlusIcon size={15} />
                      {gt("New chat")}
                    </button>
                  </div>
                </div>
              )}
              {!coding && caps?.botBrief && (
                <div>
                  <h3>{gt("Routines")}</h3>
                  <div className="profile-card">
                    <button
                      type="button"
                      className="messenger-list-item"
                      onClick={() => {
                        if (weekday)
                          return openBotPanel({ environmentId, botId: lead.id, weekday: true });
                        closeChatPanel();
                        openBrief({ environmentId, botId: lead.id });
                      }}
                    >
                      <AlarmClockIcon size={18} />
                      <span className="flex flex-1 flex-col gap-0.5">
                        {gt("Morning brief")}
                        <span className="text-xs text-(--chat-faint)">
                          {weekday ? (
                            <WeekdayStatus environmentId={environmentId} botId={lead.id} />
                          ) : (
                            <MorningStatus environmentId={environmentId} botId={lead.id} />
                          )}
                        </span>
                      </span>
                      <ChevronRightIcon size={15} />
                    </button>
                  </div>
                </div>
              )}
              <div className="profile-card">
                {!coding && composer ? (
                  <Menu>
                    <MenuTrigger render={<button type="button" className="messenger-list-item" />}>
                      {provider}
                    </MenuTrigger>
                    <MenuPopup variant="messenger" data-chat-options align="center">
                      <MenuItem onClick={edit}>{gt("Profile & model")}</MenuItem>
                      <MenuItem onClick={controls}>{gt("More composer controls")}</MenuItem>
                    </MenuPopup>
                  </Menu>
                ) : (
                  <button type="button" className="messenger-list-item" onClick={edit}>
                    {provider}
                  </button>
                )}
                {details.map(({ icon: Icon, label, value, click }) => (
                  <button key={label} type="button" className="messenger-list-item" onClick={click}>
                    <Icon size={16} />
                    <span className="flex-1">{label}</span>
                    <span className="max-w-1/2 truncate text-(--chat-sub)">{value}</span>
                    <ChevronRightIcon size={14} />
                  </button>
                ))}
              </div>
              {coding && composer && (
                <button className="profile-action" type="button" onClick={controls}>
                  {gt("More composer controls")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </aside>
  );
}
