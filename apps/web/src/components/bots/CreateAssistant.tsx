import type { Appearance } from "@t3tools/client-runtime/bot-mascots";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { AgentProject, useAgentProject } from "./AgentProject";
import { BotAvatar } from "./BotAvatar";
import { CharacterPicker } from "./CharacterPicker";
import { openBotPanel } from "./botPanel";
import { emptyProfile } from "./starters";
import { useBotWrite, useOpenBotHome } from "./useBots";

export function CreateAssistant({
  environmentId,
  agent,
  close,
}: {
  environmentId: EnvironmentId;
  agent: { name: string } | undefined;
  close: () => void;
}) {
  const gt = useGT();
  const write = useBotWrite(environmentId);
  const openHome = useOpenBotHome(environmentId);
  const target = useAgentProject(environmentId);
  const [coding, setCoding] = useState(!!agent);
  const [projectStep, setProjectStep] = useState(false);
  const [name, setName] = useState(agent?.name ?? "");
  const [soul, setSoul] = useState("");
  const [appearance, setAppearance] = useState<Appearance>();
  const [opening, setOpening] = useState(false);
  const busy = write.saving || opening;
  const profile = appearance ?? { avatar: coding ? "Bolt" : "Sunny" };
  const destination = target.selected;
  async function next() {
    if (busy || !name.trim()) return;
    if (coding && !projectStep) {
      setProjectStep(true);
      return;
    }
    if (coding && !destination) return;
    const result = await write.save({
      type: "create",
      profile: {
        ...emptyProfile,
        ...profile,
        name: name.trim(),
        soul: soul.trim() || gt("No additional instructions."),
        kind: coding ? "coding" : "bot",
        ...(coding && { autoDelegate: true }),
      },
    });
    if (!result) return;
    setOpening(true);
    const agent = { id: result.id, modelSelection: null };
    if (coding && destination) {
      const opened = await target.open({ projectId: destination.id, agent });
      if (!opened) return openBotPanel({ environmentId, newChatFor: agent.id });
    } else {
      try {
        await openHome({ ...agent, homeThreadId: null });
      } catch {
        toastManager.add({ type: "error", title: gt("Bot unavailable") });
      }
    }
    close();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogPopup variant="messenger" initialFocus={false}>
        <DialogTitle>
          {projectStep ? gt("Choose a project") : agent ? gt("Create coding agent") : gt("Create")}
        </DialogTitle>
        <form
          className="messenger-dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            void next();
          }}
        >
          <fieldset disabled={busy} className="min-w-0">
            {projectStep ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2.25">
                  <BotAvatar avatar={profile} size={36} />
                  <div className="min-w-0">
                    <div className="truncate">{name}</div>
                    <p className="messenger-note">
                      {gt("Coding agent")} · {gt("Chat default")}
                    </p>
                  </div>
                </div>
                <AgentProject target={target} />
                <p className="messenger-note">
                  {gt(
                    "This is the first chat’s project. {name} can work on other projects in separate chats.",
                    { name: name.trim() },
                  )}
                </p>
              </div>
            ) : (
              <div className="messenger-creation">
                {!agent && (
                  <div
                    className="messenger-segments"
                    role="group"
                    aria-label={gt("New bot or agent")}
                  >
                    <button
                      type="button"
                      aria-pressed={!coding}
                      onClick={() => {
                        write.reset();
                        setCoding(false);
                      }}
                    >
                      {gt("Bot")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={coding}
                      onClick={() => {
                        write.reset();
                        setCoding(true);
                      }}
                    >
                      {gt("Coding agent")}
                    </button>
                  </div>
                )}
                <p className="messenger-note text-center">
                  {coding
                    ? gt("Work on code in one or more project chats.")
                    : gt("One ongoing chat for everyday tasks and routines.")}
                </p>
                <div className="messenger-character-preview">
                  <BotAvatar avatar={profile} size={72} />
                </div>
                <CharacterPicker profile={profile} change={setAppearance} />
                <label className="messenger-field">
                  {gt("Name")}
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={64}
                    autoComplete="off"
                    required
                    pattern=".*\S.*"
                    placeholder={coding ? gt("e.g. Bolt") : gt("e.g. Sunny")}
                  />
                </label>
                <label className="messenger-field">
                  {gt("Instructions")} <span>{gt("(optional)")}</span>
                  <textarea
                    rows={2}
                    maxLength={16000}
                    value={soul}
                    onChange={(event) => setSoul(event.target.value)}
                    placeholder={
                      coding
                        ? gt("What should your agent do when it changes code?")
                        : gt("What should your bot help you with?")
                    }
                  />
                </label>
              </div>
            )}
            {write.error && (
              <p role="alert" className="mt-3 text-sm text-destructive-foreground">
                {write.error}
              </p>
            )}
            <div className="messenger-actions">
              <button
                type="button"
                onClick={() => {
                  if (projectStep) {
                    write.reset();
                    setProjectStep(false);
                  } else close();
                }}
              >
                {projectStep ? gt("Back") : gt("Cancel")}
              </button>
              <button
                type="submit"
                className="messenger-solid"
                disabled={projectStep && !destination}
              >
                {projectStep
                  ? gt("Create agent")
                  : coding
                    ? gt("Choose project")
                    : gt("Create bot")}
              </button>
            </div>
          </fieldset>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
