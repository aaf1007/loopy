import { chatIdentity } from "@t3tools/client-runtime/bot-jobs";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isCodingAgent, type EnvironmentId, type ModelSelection } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { openCommandPalette } from "~/commandPaletteBus";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useEnvironment } from "~/state/environments";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useAgentChats, useNavigateAgentChat, type AgentChat } from "./AgentChats";
import { BotAvatar } from "./BotAvatar";
import { BotModelPicker } from "./BotProfileFields";
import { TargetProject, useTargetProject } from "./ProjectFields";
import { useBots } from "./useBots";

function PreviousChat({ chat, close }: { chat: AgentChat; close: () => void }) {
  const gt = useGT();
  const open = useNavigateAgentChat();
  const draft = useComposerDraftStore((state) =>
    chat.draftId ? state.getComposerDraft(chat.draftId)?.prompt.trim().slice(0, 80) : null,
  );
  return (
    <Button
      size="sm"
      variant="ghost"
      className="w-full min-w-0 justify-start"
      onClick={() => {
        close();
        void open(chat);
      }}
    >
      <span className="min-w-0 flex-1 truncate text-start">
        {chat.thread?.title || draft || gt("New chat")}
      </span>
      <span className="max-w-1/3 truncate text-muted-foreground">{chat.project}</span>
    </Button>
  );
}

function PreviousChats({
  environmentId,
  id,
  close,
}: {
  environmentId: EnvironmentId;
  id: string;
  close: () => void;
}) {
  const gt = useGT();
  const chats = useAgentChats(environmentId).get(id);
  if (!chats?.length) return null;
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
  const target = useTargetProject(environmentId, null);
  const create = useNewThreadHandler();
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
    const opened = await create(scopeProjectRef(environmentId, target.selected.id), {
      bot: {
        id: agent.id,
        home: false,
        ...(agent.membership && { leadId: agent.membership.leadId }),
        ...(!allowApps && { connectorAccess: "none" }),
      },
      botModel: selection,
      branch: shared ? null : "HEAD",
      envMode: shared ? "local" : "worktree",
      startFromOrigin: false,
      worktreePath: null,
    }).catch(() => null);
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
      <DialogPopup variant="conversation" className="max-w-md">
        <DialogHeader>
          <div className="flex min-w-0 items-center gap-3">
            {agent && <BotAvatar avatar={agent.avatar} size={40} />}
            <div className="min-w-0">
              <DialogTitle>{gt("New chat")}</DialogTitle>
              <DialogDescription>
                <span className="block truncate">
                  {agent?.name} · {host?.label}
                </span>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <DialogPanel>
          {!available ? (
            <p role="status">{issue || data ? gt("Bot unavailable") : gt("Loading…")}</p>
          ) : (
            <div className="grid gap-4">
              {agent.membership && (
                <PreviousChats environmentId={environmentId} id={agentId} close={close} />
              )}
              {target.projects.length ? (
                <TargetProject {...target} />
              ) : (
                <Button
                  variant="outline"
                  onClick={() => {
                    close();
                    openCommandPalette({ open: "add-project" });
                  }}
                >
                  <PlusIcon />
                  {gt("Add project")}
                </Button>
              )}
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
              {target.selected && shared && (
                <p className="break-all text-xs text-warning-foreground">
                  {target.selected.workspaceRoot}
                </p>
              )}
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
              {failed && <p role="alert">{gt("Project unavailable")}</p>}
            </div>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="ghost" size="pill" onClick={close} disabled={opening}>
            {gt("Cancel")}
          </Button>
          <Button
            variant="inverse"
            size="pill"
            disabled={!available || !target.selected || opening}
            onClick={() => void start()}
          >
            {gt("New chat")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
