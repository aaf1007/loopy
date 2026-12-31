import type {
  BotDirectory,
  BotDocument,
  BotKind,
  BotProfile,
  BotStarter,
} from "@t3tools/contracts";
import { isCodingAgent } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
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
import { Label } from "../ui/label";
import { Input } from "../ui/input";
import { MemberForm } from "./MemberForm";
import { CreateAssistant } from "./CreateAssistant";
import { BotTeam } from "./BotTeam";
import { Switch } from "../ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { BotAvatar } from "./BotAvatar";
import { BotConnectors, type ConnectorEditorTarget } from "./BotConnectors";
import { BotMemory } from "./BotMemory";
import type { NoteDraft } from "./NoteOptions";
import { BotProfileFields } from "./BotProfileFields";
import { openBotPanel, openBrief, type BotPanel, type BotTab } from "./botPanel";
import { selectDraftBot, useBots, useBotWrite, useOpenBotHome } from "./useBots";

import { emptyProfile, starters } from "./starters";

function profileOf(document: BotDocument | null): BotProfile {
  if (!document) return emptyProfile;
  const { name, avatar, modelSelection, soul, enabled, memoryMode, grants } = document;
  return {
    name,
    avatar,
    modelSelection,
    soul,
    enabled,
    memoryMode,
    grants,
    ...(document.character && { character: document.character }),
    ...(document.kind && { kind: document.kind }),
    ...(document.autoDelegate !== undefined && { autoDelegate: document.autoDelegate }),
  };
}

type Props = { target: BotPanel; close: () => void };

export default function BotDialog({ target: requested, close }: Props) {
  const gt = useGT();
  const { botId, environmentId } = requested;
  const directory = useBots(environmentId);
  const host = useEnvironment(environmentId)?.serverConfig;
  const openHome = useOpenBotHome(environmentId);
  const choices = directory.data?.bots.filter((bot) => bot.enabled && bot.kind !== "coding") ?? [];
  const member = requested.details && directory.data?.teammates?.find((item) => item.id === botId);
  const target = member
    ? { ...requested, details: false, memberOf: member.membership.leadId }
    : requested;
  const leadId = target.teamFor ?? target.memberOf;
  const lead = directory.data?.bots.find((bot) => bot.id === leadId && bot.enabled);
  const detail = useEnvironmentQuery(
    directory.manage && botId && !target.details
      ? serverEnvironment.botsGet({
          environmentId,
          input: { id: botId, ...(target.memberOf && { leadId: target.memberOf }) },
        })
      : null,
  );
  const summary = target.details && directory.data?.bots.find((bot) => bot.id === botId);
  const unavailable = !directory.manage
    ? gt("Bot settings are unavailable on this host.")
    : directory.error || detail.error;
  if (
    !botId &&
    !leadId &&
    !target.details &&
    !target.brief &&
    !target.starter &&
    !target.draftId &&
    !target.tab &&
    directory.manage &&
    directory.data &&
    host?.scratchWorkspaceRoot &&
    host.environment.capabilities.botProjectChats
  )
    return (
      <CreateAssistant environmentId={environmentId} close={close} agent={target.createAgent} />
    );
  const settings = !!botId && !target.details && !target.docked && !target.teamFor;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup
        variant={target.docked || settings ? "messenger" : "conversation"}
        data-assistant-settings={(settings && target.tab !== "memory") || undefined}
        className={target.details || target.docked || settings ? undefined : "max-w-xl"}
      >
        {target.teamFor && lead && directory.manage ? (
          <BotTeam target={target} lead={lead} members={directory.data?.teammates ?? []} />
        ) : target.details ? (
          summary ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  <span className="block truncate pe-6 text-base">{summary.name}</span>
                </DialogTitle>
                <div className="flex min-w-0 items-center gap-3">
                  <BotAvatar avatar={summary} size={40} />
                  <div className="min-w-0">
                    <span className="block truncate text-sm font-medium">
                      {summary.starter === "loopy"
                        ? gt("Daily assistant")
                        : isCodingAgent(summary)
                          ? gt("Coding agent")
                          : directory.host}
                    </span>
                    <DialogDescription>
                      {summary.starter === "loopy"
                        ? gt("Connects requests to projects. You choose who handles each job.")
                        : isCodingAgent(summary)
                          ? directory.host
                          : gt(
                              "Your ongoing chat with {name}. Project work stays in its own thread.",
                              { name: summary.name },
                            )}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>
              <DialogPanel>
                <dl className="divide-y divide-border/60 border-b border-border/60 text-caption">
                  <div className="flex justify-between gap-4 py-2">
                    <dt className="text-muted-foreground">{gt("Scope")}</dt>
                    <dd className="text-end">{gt("Home · No project")}</dd>
                  </div>
                  <div className="flex justify-between gap-4 py-2">
                    <dt className="text-muted-foreground">{gt("Access")}</dt>
                    <dd className="text-end">
                      {!summary.enabled
                        ? gt("Disabled")
                        : summary.needsReview
                          ? gt("Review connector access")
                          : gt("Ask before starting project work")}
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-caption leading-5 text-muted-foreground">
                  {gt(
                    "Each project thread keeps its own history. Only the approved task goes to the worker.",
                  )}
                </p>
              </DialogPanel>
              <DialogFooter variant="bare">
                <Button size="pill" variant="inverse" onClick={close}>
                  <span className="max-w-32 truncate">
                    {gt("Open {name} chat", { name: summary.name })}
                  </span>
                </Button>
                {directory.manage && (
                  <>
                    <Button
                      size="pill"
                      variant="ghost"
                      onClick={() =>
                        openBotPanel({ environmentId, botId: summary.id, tab: "memory" })
                      }
                    >
                      {gt("Memory", { $context: "saved bot notes" })}
                    </Button>
                    <Button
                      size="pill"
                      variant="ghost"
                      onClick={() => openBotPanel({ environmentId, botId: summary.id })}
                    >
                      {gt("Edit bot")}
                    </Button>
                  </>
                )}
              </DialogFooter>
            </>
          ) : (
            <DialogHeader>
              <DialogTitle>{gt("Bots")}</DialogTitle>
              <DialogDescription>
                {directory.data || directory.issue ? gt("Bot unavailable") : gt("Loading…")}
              </DialogDescription>
            </DialogHeader>
          )
        ) : target.brief && directory.available && directory.data ? (
          <>
            <DialogHeader>
              <DialogTitle>{gt("Morning brief")}</DialogTitle>
              <DialogDescription>
                {gt("Choose a bot on {host}, then select what to read.", { host: directory.host })}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-2">
                {choices.map((bot) => (
                  <Button
                    key={bot.id}
                    variant="outline"
                    onClick={async () => {
                      await openHome(bot);
                      close();
                      openBrief({ environmentId, botId: bot.id });
                    }}
                  >
                    <BotAvatar avatar={bot} size={20} />
                    {bot.name}
                  </Button>
                ))}
                {directory.manage &&
                  !directory.data.bots.some((bot) => bot.starter === "loopy") && (
                    <Button
                      variant="outline"
                      onClick={() => openBotPanel({ environmentId, starter: "loopy" })}
                    >
                      {gt("Set up Loopy")}
                    </Button>
                  )}
                {!choices.length &&
                  (!directory.manage ||
                    directory.data.bots.some((bot) => bot.starter === "loopy")) && (
                    <p className="text-sm text-muted-foreground">
                      {gt("Enable a bot to prepare a brief.")}
                    </p>
                  )}
              </div>
            </DialogPanel>
          </>
        ) : !target.teamFor &&
          (!target.memberOf || lead) &&
          directory.manage &&
          directory.data &&
          (!botId || (detail.data && detail.data.membership?.leadId === target.memberOf)) ? (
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
  const [note, setNote] = useState<NoteDraft | null>(null);
  const [edits, setEdits] = useState<{ base: BotProfile; profile: BotProfile } | null>(null);
  const [connector, setConnector] = useState<ConnectorEditorTarget | null>(
    target.newServer && target.tab === "connectors"
      ? { connector: null, app: target.newServer }
      : null,
  );
  const write = useBotWrite(environmentId);
  const openHome = useOpenBotHome(environmentId);
  const [starter, setStarter] = useState<BotStarter | undefined>(target.starter);
  const lead = directory.bots.find((bot) => bot.id === target.memberOf && bot.enabled);
  const [roleEdit, setRoleEdit] = useState<{ initial: string; value: string } | null>(null);
  const originalRole = document?.membership?.role ?? "";
  const changed = edits || roleEdit;
  const teammates =
    !lead || document || (changed && !target.docked)
      ? []
      : ([
          {
            name: "Scout",
            appearance: {
              avatar: "Scout",
              ...(lead.starter === "loopy" && {
                character: { face: "Scout", color: "#f5b72c" } as const,
              }),
            },
            kind: "coding",
            role: lead.starter === "loopy" ? gt("Code review") : gt("Testing"),
            soul: gt(
              "Check the change independently. Report what you tested, what failed and what you could not verify.",
            ),
          },
          {
            name: "Patch",
            appearance: { avatar: "Sunny", character: { face: "Comet", color: "#f55d69" } },
            kind: "coding",
            role: gt("Builds"),
            soul: gt(
              "Make the requested change in the assigned files. Run relevant checks and summarize the patch.",
            ),
          },
          {
            name: "Echo",
            appearance: { avatar: "Echo" },
            kind: "bot",
            role: gt("Writing"),
            soul: gt(
              "Draft a concise reply from the supplied brief. Leave it for review without sending it.",
            ),
          },
        ] as const);
  function done() {
    if (lead && !target.docked)
      openBotPanel({
        environmentId,
        teamFor: lead.id,
        ...(target.projectId && { projectId: target.projectId }),
      });
    else close();
  }
  const supportsRoles = environment?.serverConfig?.environment?.capabilities.botProjectChats;
  const [choice, setChoice] = useState<BotKind>(draftId || target.docked ? "coding" : "bot");
  const kind = document
    ? document.kind
    : !supportsRoles
      ? undefined
      : starter === "bolt"
        ? "coding"
        : starter === "loopy"
          ? "bot"
          : choice;
  const role =
    roleEdit?.value ??
    (target.docked && !document
      ? kind === "coding"
        ? gt("Code review")
        : gt("Writing")
      : originalRole);
  const saved = starter && !document ? starters[starter] : profileOf(document);
  const profile =
    edits?.profile ??
    (target.docked && !document
      ? ({ ...saved, avatar: "Sunny", character: { face: "Nova", color: "#726ef1" } } as const)
      : saved);
  const stale =
    (edits && JSON.stringify(edits.base) !== JSON.stringify(saved)) ||
    (roleEdit && originalRole !== roleEdit.initial);
  const canSave =
    (!lead || !!role.trim()) &&
    !!profile.name.trim() &&
    !!profile.soul.trim() &&
    !stale &&
    !write.saving;
  function change(patch: Partial<BotProfile>) {
    write.reset();
    setEdits((prior) => {
      const updated = { ...(prior?.profile ?? profile), ...patch };
      if (patch.avatar && !patch.character) delete updated.character;
      return { base: prior?.base ?? saved, profile: updated };
    });
  }
  async function submit() {
    if (!canSave) return;
    const { autoDelegate, ...settings } = profile;
    const value = {
      ...settings,
      ...(kind === "coding" && !lead && { autoDelegate: autoDelegate !== false }),
      ...(lead && { memoryMode: "manual" as const, grants: [] }),
      ...(kind && { kind }),
      name: profile.name.trim(),
      soul: profile.soul.trim(),
    };
    const result = await write.save(
      document
        ? {
            type: "update",
            id: document.id,
            revision: document.revision,
            profile: value,
            ...(lead && { leadId: lead.id, role: role.trim() }),
          }
        : lead
          ? {
              type: "addTeammate",
              lead: { id: lead.id, revision: lead.revision },
              role: role.trim(),
              profile: value,
            }
          : { type: "create", profile: value, ...(starter ? { starter } : {}) },
    );
    if (!result) return;
    done();
    if (document || lead) return;
    const bot = { id: result.id, homeThreadId: null, modelSelection: profile.modelSelection };
    if (draftId && kind !== "bot" && (kind !== "coding" || target.projectId)) {
      selectDraftBot(draftId, { ...bot, ...(kind && { kind }) }, environmentId);
    } else if (kind === "coding") {
      openBotPanel({ environmentId, newChatFor: bot.id });
    } else if (environment?.serverConfig?.scratchWorkspaceRoot) {
      await openHome(bot);
      if (starter === "loopy") openBrief({ environmentId, botId: bot.id });
    }
  }
  if (target.docked && lead && kind) {
    return (
      <MemberForm
        target={target}
        lead={lead}
        members={directory.teammates ?? []}
        profile={profile}
        templates={teammates}
        kind={kind}
        role={role}
        change={change}
        choose={(kind, role) => {
          if (!document) setChoice(kind);
          setRoleEdit({ initial: roleEdit?.initial ?? originalRole, value: role });
        }}
        stale={!!stale}
        reload={() => {
          setEdits(null);
          setRoleEdit(null);
          write.reset();
        }}
        error={write.error}
        busy={write.saving}
        close={done}
        save={() => void submit()}
      />
    );
  }
  const memory = tab === "memory" && document && (
    <BotMemory target={target} document={document} editor={{ draft: note, setDraft: setNote }} />
  );
  if (note && memory)
    return (
      <>
        <DialogTitle>{note.version ? gt("Edit memory") : gt("Add memory")}</DialogTitle>
        <div className="messenger-dialog-body" data-memory-editor="">
          {memory}
        </div>
      </>
    );
  if (target.tab === "memory" && memory)
    return (
      <>
        <DialogTitle>
          <span className="block truncate">
            {gt("Memory", { $context: "saved bot notes" })} · {lead && lead.name + " · "}
            {document.name}
          </span>
        </DialogTitle>
        <div className="messenger-dialog-body space-y-4">{memory}</div>
        <DialogFooter variant="bare">
          <button
            type="button"
            className={
              document.notes.some((note) => note.status === "suggested")
                ? "messenger-muted"
                : "messenger-solid"
            }
            onClick={done}
          >
            {gt("Done")}
          </button>
        </DialogFooter>
      </>
    );
  const host = environment?.label ?? environmentId;
  return (
    <>
      <DialogHeader>
        <div className="flex min-w-0 items-center gap-3 pe-6">
          <BotAvatar avatar={profile} size={44} />
          <div className="min-w-0 flex-1">
            <DialogTitle>
              <span className="block truncate">
                {document
                  ? document.name
                  : lead
                    ? gt("Add teammate")
                    : supportsRoles
                      ? gt("New bot or agent")
                      : gt("New bot")}
              </span>
            </DialogTitle>
            <DialogDescription>
              <span className="block truncate">
                {lead ? lead.name + " · " : ""}
                {host}
              </span>
            </DialogDescription>
          </div>
        </div>
        {!connector && !note && (
          <div className="messenger-segments mt-2" role="group" aria-label={gt("Bot settings")}>
            <button
              type="button"
              aria-pressed={tab === "profile"}
              onClick={() => setTab("profile")}
            >
              {gt("Profile")}
            </button>
            {!lead && (
              <button
                type="button"
                aria-pressed={tab === "connectors"}
                onClick={() => setTab("connectors")}
              >
                {gt("Connectors")}
              </button>
            )}
            {document && (
              <button
                type="button"
                aria-pressed={tab === "memory"}
                onClick={() => setTab("memory")}
              >
                {gt("Memory", { $context: "saved bot notes" })}
              </button>
            )}
          </div>
        )}
      </DialogHeader>
      <DialogPanel key={note ? "note" : tab}>
        {tab === "profile" && !document && supportsRoles && (
          <div className="mb-4 space-y-2">
            <ToggleGroup
              aria-label={gt("Type")}
              value={kind ? [kind] : []}
              onValueChange={([next]) => {
                if (next !== "bot" && next !== "coding") return;
                if (next === kind) return;
                if (starter && edits) setEdits({ ...edits, base: emptyProfile });
                setStarter(undefined);
                setChoice(next);
              }}
            >
              <ToggleGroupItem value="bot">{gt("Bot")}</ToggleGroupItem>
              <ToggleGroupItem value="coding">{gt("Coding agent")}</ToggleGroupItem>
            </ToggleGroup>
            <p className="text-xs text-muted-foreground">
              {lead
                ? gt("This teammate has its own notes and no access to connected apps.")
                : kind === "coding"
                  ? gt("Start a project chat for each task, with its own changes and terminal.")
                  : gt("One ongoing chat for your plans, apps and routines.")}
            </p>
          </div>
        )}
        {!environment?.serverConfig?.scratchWorkspaceRoot && !document && !draftId && (
          <p className="text-xs text-muted-foreground">
            {gt("Home is unavailable on this host. Select the bot in a new project chat.")}
          </p>
        )}
        {tab === "profile" &&
          !document &&
          !edits &&
          !lead &&
          environment?.serverConfig?.environment?.capabilities.botBrief && (
            <div className="mb-4 grid gap-2">
              <div role="group" aria-label={gt("Starter bots")} className="flex flex-wrap gap-2">
                {(["loopy", "bolt"] as const)
                  .filter(
                    (key) =>
                      (supportsRoles ||
                        key !== "bolt" ||
                        environment?.serverConfig?.environment?.capabilities.privateFixes) &&
                      !directory.bots.some((bot) => bot.starter === key),
                  )
                  .map((key) => (
                    <Button
                      key={key}
                      size="sm"
                      variant={starter === key ? "secondary" : "outline"}
                      aria-pressed={starter === key}
                      onClick={() => setStarter(key)}
                    >
                      <BotAvatar avatar={starters[key].avatar} size={18} />
                      {starters[key].name}
                    </Button>
                  ))}
                {starter && (
                  <Button size="sm" variant="ghost-muted" onClick={() => setStarter(undefined)}>
                    {gt("Start blank")}
                  </Button>
                )}
              </div>
              {starter && (
                <p className="text-xs text-muted-foreground">
                  {starter === "loopy"
                    ? gt(
                        "Get a morning brief from projects you select. Nothing runs until you ask.",
                      )
                    : gt("Reproduce a bug and check a private fix in a project thread.")}
                </p>
              )}
            </div>
          )}
        {tab === "profile" && lead && (
          <div className="mb-3 space-y-2">
            {!!teammates.length && (
              <div className="mb-4 flex flex-wrap gap-2">
                {teammates.map(({ name, appearance, kind, role, soul }) => (
                  <Button
                    key={name}
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setChoice(kind);
                      setRoleEdit({ initial: originalRole, value: role });
                      change({ name, ...appearance, soul });
                    }}
                  >
                    <BotAvatar avatar={appearance} size={18} />
                    {name} · {role}
                  </Button>
                ))}
              </div>
            )}
            <Label htmlFor="bot-role">{gt("Role")}</Label>
            <Input
              id="bot-role"
              maxLength={64}
              value={role}
              onChange={(event) =>
                setRoleEdit({
                  initial: roleEdit?.initial ?? originalRole,
                  value: event.target.value,
                })
              }
            />
          </div>
        )}
        {tab === "profile" && (
          <BotProfileFields
            manualOnly={!!lead}
            environmentId={environmentId}
            projectId={target.projectId ?? null}
            profile={profile}
            change={change}
          />
        )}
        {tab === "profile" && !lead && kind === "coding" && (
          <label
            htmlFor="auto-delegate"
            className="mt-4 flex items-center justify-between gap-3 text-sm font-medium"
          >
            {gt("Delegate independent work automatically")}
            <Switch
              id="auto-delegate"
              checked={profile.autoDelegate !== false}
              onCheckedChange={(autoDelegate) => change({ autoDelegate })}
            />
          </label>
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
        {memory}
        {stale && (
          <p role="alert" className="text-sm text-warning-foreground">
            {gt("Someone changed this profile. Reload to use the latest version.")}
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                setEdits(null);
                setRoleEdit(null);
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
      {!connector && !note && (
        <DialogFooter variant="bare">
          <Button
            size="pill"
            variant={changed || !document ? "ghost" : "inverse"}
            disabled={write.saving}
            onClick={done}
          >
            {changed || !document ? gt("Cancel") : gt("Done")}
          </Button>
          {(changed || !document) && (
            <Button size="pill" variant="inverse" disabled={!canSave} onClick={() => void submit()}>
              {write.saving
                ? gt("Saving…")
                : document
                  ? gt("Save changes")
                  : lead
                    ? gt("Add teammate")
                    : kind === "coding"
                      ? gt("Create coding agent")
                      : gt("Create bot")}
            </Button>
          )}
        </DialogFooter>
      )}
    </>
  );
}
