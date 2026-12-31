import { chatIdentity } from "@t3tools/client-runtime/bot-jobs";
import { isCodingAgent, type EnvironmentId, type ModelSelection } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useAgentChats, useNavigateAgentChat, type AgentChat } from "./AgentChats";
import { BotAvatar } from "./BotAvatar";
import { BotModelPicker } from "./BotProfileFields";
import { AgentProject, useAgentProject } from "./AgentProject";
import { useBots } from "./useBots";

function PreviousChat({ chat, close }: { chat: AgentChat; close: () => void }) {
  const gt = useGT();
  const open = useNavigateAgentChat();
  const draft = useComposerDraftStore((state) =>
    chat.draftId ? state.getComposerDraft(chat.draftId)?.prompt.trim().slice(0, 80) : null,
  );
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="w-full min-w-0 justify-start"
      onClick={() => {
        close();
        void open(chat);
      }}
    >
      <span className="min-w-0 flex-1 truncate text-start">
        {chat.title || draft || gt("New chat")}
      </span>
      <span className="max-w-1/3 truncate text-muted-foreground">{chat.project}</span>
    </Button>
  );
}

function PreviousChats({ chats, close }: { chats: AgentChat[]; close: () => void }) {
  const gt = useGT();
  if (!chats.length) return null;
  return (
    <section className="min-w-0 border-b pb-3">
      <h3 className="mb-1 text-xs text-muted-foreground">{gt("Chats")}</h3>
      <div className="max-h-32 overflow-y-auto">
        {chats.map((chat) => (
          <PreviousChat key={chat.ref.threadId} chat={chat} close={close} />
        ))}
      </div>
    </section>
  );
}

export default function AgentChatDialog({
  environmentId,
  agentId,
  close,
}: {
  environmentId: EnvironmentId;
  agentId: string;
  close: () => void;
}) {
  const gt = useGT();
  const host = useEnvironment(environmentId);
  const { data, issue } = useBots(environmentId);
  const agent = chatIdentity(data, agentId);
  const target = useAgentProject(environmentId);
  const chatsFor = useAgentChats(environmentId);
  const chats = chatsFor(agent);
  const count = chats.filter((chat) => chat.projectId === target.selected?.id).length;
  const [chatName, setChatName] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [shared, setShared] = useState(false);
  const [apps, setApps] = useState(false);
  const [model, setModel] = useState<ModelSelection | null | undefined>();
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const available =
    host?.serverConfig?.environment.capabilities.botProjectChats &&
    agent?.enabled &&
    isCodingAgent(agent);
  const selection = model === undefined ? (agent?.modelSelection ?? null) : model;
  const allowApps = !!(apps && agent?.toolCount && !agent.needsReview);
  async function start() {
    if (!available || !agent || opening || !target.selected) return;
    setOpening(true);
    setFailed(false);
    const opened = await target.open({
      projectId: target.selected.id,
      agent: { ...agent, modelSelection: selection },
      chatName,
      shared,
      allowApps,
    });
    setOpening(false);
    if (opened) close();
    else setFailed(true);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !opening) close();
      }}
    >
      <DialogPopup variant="messenger">
        <DialogTitle>{gt("New chat")}</DialogTitle>
        <form
          className="messenger-dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          {!available ? (
            <p role="status">{issue || data ? gt("Bot unavailable") : gt("Loading…")}</p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2.25">
                <BotAvatar avatar={agent} size={26} />
                <strong className="truncate font-semibold" dir="auto">
                  {agent.name}
                </strong>
                <span className="messenger-note">
                  ·{" "}
                  {gt("{count, plural, one {{count} chat} other {{count} chats}}", {
                    count: chats.length,
                  })}
                </span>
              </div>
              {agent.membership && <PreviousChats chats={chats} close={close} />}
              <div className="flex flex-col gap-1.5">
                <AgentProject target={target} />
                {target.selected && count > 0 && (
                  <p className="messenger-note">
                    {gt(
                      "{count, plural, one {{count} other chat in {project}} other {{count} other chats in {project}}}",
                      { count, project: target.selected.title },
                    )}
                  </p>
                )}
              </div>
              <label className="messenger-field">
                {gt("Chat name")} <span>{gt("(optional)")}</span>
                <input
                  value={chatName}
                  onChange={(event) => setChatName(event.target.value)}
                  maxLength={62}
                  autoComplete="off"
                  placeholder={gt("Name this task")}
                />
              </label>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
                className="messenger-note cursor-pointer text-start hover:underline"
              >
                <span className="sr-only">{gt("Advanced")}</span>
                {expanded
                  ? gt("Show less")
                  : shared
                    ? gt("Shared checkout")
                    : gt(
                        "This chat will have its own history and working copy. Work starts when you send a message.",
                      )}
              </button>
              {expanded && (
                <>
                  <ToggleGroup
                    aria-label={gt("Worktree")}
                    value={[shared ? "local" : "worktree"]}
                    onValueChange={([mode]) => {
                      if (mode) setShared(mode === "local");
                    }}
                  >
                    <ToggleGroupItem value="worktree">{gt("Private worktree")}</ToggleGroupItem>
                    <ToggleGroupItem value="local">{gt("Shared checkout")}</ToggleGroupItem>
                  </ToggleGroup>
                  <BotModelPicker
                    environmentId={environmentId}
                    projectId={target.selected?.id ?? null}
                    selection={selection}
                    choose={setModel}
                    tools={allowApps}
                  />
                  {!!agent.toolCount && (
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={allowApps}
                        disabled={agent.needsReview}
                        onCheckedChange={(on) => setApps(on === true)}
                      />
                      {agent.needsReview ? gt("Review connector access") : gt("Use connected apps")}
                    </label>
                  )}
                </>
              )}
              {shared && target.selected && (
                <p className="break-all text-xs text-warning-foreground">
                  {target.selected.workspaceRoot}
                </p>
              )}
              {!expanded && allowApps && (
                <p className="messenger-note">{gt("Use connected apps")}</p>
              )}
              {failed && <p role="alert">{gt("Project unavailable")}</p>}
            </div>
          )}
          <div className="messenger-actions">
            <button type="button" onClick={close} disabled={opening}>
              {gt("Cancel")}
            </button>
            <button
              type="submit"
              className="messenger-solid"
              disabled={!available || !target.selected || opening}
            >
              {gt("Create chat")}
            </button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
