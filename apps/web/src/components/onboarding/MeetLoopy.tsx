import { useAtomValue } from "@effect/atom-react";
import {
  isManagedDriverAllowed,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { completeOnboarding } from "~/onboarding/firstRun";
import { welcomeAgentState } from "~/onboarding/welcomePage.logic";
import { getDefaultProviderInstanceModel, providerInstanceEntriesFor } from "~/providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotAvatar } from "../bots/BotAvatar";
import { starters } from "../bots/starters";
import { useBots, useBotWrite, useOpenBotHome } from "../bots/useBots";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";

export function MeetLoopy({
  environmentId,
  setup,
  children,
  firstRun = false,
}: {
  environmentId: EnvironmentId;
  setup: () => void;
  children: ReactNode;
  firstRun?: boolean;
}) {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const supported =
    !!config?.environment.capabilities.botProjectChats && !!config.scratchWorkspaceRoot;
  const directory = useBots(environmentId, supported);
  const open = useOpenBotHome(environmentId);
  const write = useBotWrite(environmentId);
  const [choosing, setChoosing] = useState(false);
  const [picked, pick] = useState<ProviderInstanceId>();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  if (!config) return null;
  if (!supported || !directory.manage || directory.issue) return children;
  if (!directory.data) return null;
  const existing = directory.data.bots.find((bot) => bot.starter === "loopy");
  if (existing && !existing.enabled) return children;
  const ready = providerInstanceEntriesFor(providers, config.settings, null).filter(
    (entry) =>
      isManagedDriverAllowed(config.managedPolicy, entry.driverKind) &&
      welcomeAgentState(entry.snapshot, config.settings) === "ready",
  );
  const selected = picked ? ready.find((entry) => entry.instanceId === picked) : ready[0];
  async function start() {
    if (opening) return;
    setOpening(true);
    setError("");
    try {
      const model = selected && getDefaultProviderInstanceModel(providers, selected.instanceId);
      const modelSelection =
        model && selected ? createModelSelection(selected.instanceId, model) : null;
      const bot =
        existing ??
        (await write.save({
          type: "create",
          starter: "loopy",
          profile: { ...starters.loopy, kind: "bot", modelSelection },
        }));
      if (!bot) return;
      if (firstRun) await completeOnboarding();
      await open(existing ?? { id: bot.id, homeThreadId: null, modelSelection });
    } catch {
      setError(gt("Couldn’t open the chat. Try again."));
    } finally {
      setOpening(false);
    }
  }
  const title = choosing
    ? gt("Choose a model provider")
    : existing
      ? existing.name
      : gt("Meet Loopy");
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, title)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden"
    >
      {isElectron && <WorkspacePageHeader electron />}
      <div className="flex min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both px-6 py-10">
        <section
          className="m-auto flex w-full max-w-sm flex-col items-center text-center"
          data-testid="meet-loopy"
        >
          <BotAvatar avatar={existing?.avatar ?? starters.loopy.avatar} size={72} />
          <h1 className="mt-5 text-3xl font-semibold tracking-tight text-balance">{title}</h1>
          <p className="mt-1 text-sm text-pretty text-muted-foreground">
            {choosing
              ? gt("You can change this for each bot later.")
              : gt("A bot for your day. An agent for your code.")}
          </p>
          <div className="mt-8 flex w-full max-w-68 flex-col gap-2">
            {choosing ? (
              <>
                {ready.map((entry) => (
                  <Button
                    key={entry.instanceId}
                    variant="outline"
                    size="lg"
                    aria-pressed={selected === entry}
                    onClick={() => {
                      pick(entry.instanceId);
                      setChoosing(false);
                    }}
                  >
                    {entry.displayName}
                    {selected === entry && <CheckIcon />}
                  </Button>
                ))}
                <Button variant="ghost-muted" onClick={() => setChoosing(false)}>
                  {gt("Back")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="lg"
                  disabled={opening}
                  onClick={() => (!existing && !selected ? setup() : void start())}
                >
                  {existing
                    ? gt("Open chat")
                    : selected
                      ? gt("Get started")
                      : gt("Set up a provider")}
                </Button>
                {!existing &&
                  (selected ? (
                    <Button
                      variant="ghost-muted"
                      disabled={opening}
                      onClick={() => setChoosing(true)}
                    >
                      {gt("Using {provider} · Change", { provider: selected.displayName })}
                      <ChevronRightIcon />
                    </Button>
                  ) : (
                    <Button variant="ghost-muted" disabled={opening} onClick={() => void start()}>
                      {gt("Set up later")}
                    </Button>
                  ))}
              </>
            )}
            {(selected || choosing || existing) && (
              <Button variant="ghost-muted" size="sm" disabled={opening} onClick={setup}>
                {gt("Providers and project import")}
              </Button>
            )}
            {(error || write.error) && (
              <p role="alert" className="text-sm text-destructive">
                {error || write.error}
              </p>
            )}
          </div>
        </section>
      </div>
    </SidebarInset>
  );
}
