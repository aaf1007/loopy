import type { BotDirectory, BotDocument, BotProfile } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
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
import { BotAvatar } from "./BotAvatar";
import { BotConnectors, type ConnectorEditorTarget } from "./BotConnectors";
import { BotMemory } from "./BotMemory";
import { BotProfileFields } from "./BotProfileFields";
import type { BotPanel, BotTab } from "./botPanel";
import { selectDraftBot, useBots, useBotWrite, useOpenBotHome } from "./useBots";

const emptyProfile: BotProfile = {
  name: "",
  avatar: "Scout",
  modelSelection: null,
  soul: "",
  enabled: true,
  memoryMode: "ask",
  grants: [],
};

function profileOf(document: BotDocument | null): BotProfile {
  if (!document) return emptyProfile;
  const { name, avatar, modelSelection, soul, enabled, memoryMode, grants } = document;
  return { name, avatar, modelSelection, soul, enabled, memoryMode, grants };
}

type Props = { target: BotPanel; close: () => void };

export default function BotDialog({ target, close }: Props) {
  const gt = useGT();
  const { botId, environmentId } = target;
  const directory = useBots(environmentId);
  const detail = useEnvironmentQuery(
    directory.manage && botId
      ? serverEnvironment.botsGet({ environmentId, input: { id: botId } })
      : null,
  );
  const unavailable = !directory.manage
    ? gt("Bot settings are unavailable on this host.")
    : directory.error || detail.error;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-xl">
        {directory.manage && directory.data && (!botId || detail.data) ? (
          <BotEditor
            target={target}
            close={close}
            document={detail.data}
            directory={directory.data}
          />
        ) : (
          <DialogHeader>
            <DialogTitle>{gt("Bots")}</DialogTitle>
            <DialogDescription>{unavailable || gt("Loading…")}</DialogDescription>
            {directory.manage && unavailable && (
              <Button
                variant="outline"
                onClick={() => {
                  directory.refresh();
                  if (botId) detail.refresh();
                }}
              >
                {gt("Retry")}
              </Button>
            )}
          </DialogHeader>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function BotEditor({
  target,
  close,
  document,
  directory,
}: Props & { document: BotDocument | null; directory: BotDirectory }) {
  const gt = useGT();
  const { environmentId, draftId } = target;
  const environment = useEnvironment(environmentId);
  const [tab, setTab] = useState<BotTab>(target.tab ?? "profile");
  const [edits, setEdits] = useState<{ base: BotProfile; profile: BotProfile } | null>(null);
  const [connector, setConnector] = useState<ConnectorEditorTarget | null>(null);
  const write = useBotWrite(environmentId);
  const openHome = useOpenBotHome(environmentId);
  const saved = profileOf(document);
  const profile = edits?.profile ?? saved;
  const stale = edits && JSON.stringify(edits.base) !== JSON.stringify(saved);
  const canSave = !!profile.name.trim() && !!profile.soul.trim() && !stale && !write.saving;
  function change(patch: Partial<BotProfile>) {
    write.reset();
    setEdits((prior) => ({
      base: prior?.base ?? saved,
      profile: { ...(prior?.profile ?? saved), ...patch },
    }));
  }
  async function submit() {
    if (!canSave) return;
    const value = { ...profile, name: profile.name.trim(), soul: profile.soul.trim() };
    const result = await write.save(
      document
        ? { type: "update", id: document.id, revision: document.revision, profile: value }
        : { type: "create", profile: value },
    );
    if (!result) return;
    close();
    if (document) return;
    const bot = { id: result.id, homeThreadId: null, modelSelection: profile.modelSelection };
    if (draftId) {
      const draft = useComposerDraftStore.getState().getDraftSession(draftId);
      if (draft?.environmentId === environmentId && !draft.promotedTo) selectDraftBot(draftId, bot);
    } else if (environment?.serverConfig?.scratchWorkspaceRoot) {
      await openHome(bot);
    }
  }
  const host = environment?.label ?? environmentId;
  return (
    <>
      <DialogHeader>
        <div className="flex min-w-0 items-center gap-3 pe-6">
          <BotAvatar avatar={profile.avatar} size={44} />
          <div className="min-w-0 flex-1">
            <DialogTitle>
              <span className="block truncate">{document ? document.name : gt("New bot")}</span>
            </DialogTitle>
            <DialogDescription>
              <span className="block truncate">{host}</span>
            </DialogDescription>
          </div>
        </div>
        {!connector && (
          <div className="mt-2 overflow-x-auto">
            <ToggleGroup
              aria-label={gt("Bot settings")}
              value={[tab]}
              onValueChange={([next]) => {
                if (next === "memory" || next === "profile" || next === "connectors") setTab(next);
              }}
            >
              <ToggleGroupItem value="profile">{gt("Profile")}</ToggleGroupItem>
              <ToggleGroupItem value="connectors">{gt("Connectors")}</ToggleGroupItem>
              {document && (
                <ToggleGroupItem value="memory">
                  {gt("Memory", { $context: "saved bot notes" })}
                </ToggleGroupItem>
              )}
            </ToggleGroup>
          </div>
        )}
      </DialogHeader>
      <DialogPanel key={tab}>
        {!environment?.serverConfig?.scratchWorkspaceRoot && !document && !draftId && (
          <p className="text-xs text-muted-foreground">
            {gt("Home is unavailable on this host. Select the bot in a new project chat.")}
          </p>
        )}
        {tab === "profile" && (
          <BotProfileFields
            environmentId={environmentId}
            projectId={target.projectId ?? null}
            profile={profile}
            change={change}
          />
        )}
        {tab === "connectors" && (
          <BotConnectors
            environmentId={environmentId}
            host={host}
            directory={directory}
            grants={profile.grants}
            change={(grants) => change({ grants })}
            editing={connector}
            edit={setConnector}
          />
        )}
        {tab === "memory" && document && <BotMemory target={target} document={document} />}
        {stale && (
          <p role="alert" className="text-sm text-warning-foreground">
            {gt("Someone changed this profile. Reload to use the latest version.")}
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                setEdits(null);
                write.reset();
              }}
            >
              {gt("Reload")}
            </Button>
          </p>
        )}
        {write.error && (
          <p role="alert" className="text-sm text-destructive-foreground">
            {write.error}
          </p>
        )}
      </DialogPanel>
      {!connector && (
        <DialogFooter>
          <Button variant="outline" disabled={write.saving} onClick={close}>
            {edits || !document ? gt("Cancel") : gt("Done")}
          </Button>
          {(edits || !document) && (
            <Button disabled={!canSave} onClick={() => void submit()}>
              {write.saving ? gt("Saving…") : document ? gt("Save changes") : gt("Create bot")}
            </Button>
          )}
        </DialogFooter>
      )}
    </>
  );
}
