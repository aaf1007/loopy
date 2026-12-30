import { useAtomValue } from "@effect/atom-react";
import {
  isManagedDriverAllowed,
  type EnvironmentId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronRightIcon,
  CodeXmlIcon,
  GlobeIcon,
  SunIcon,
} from "lucide-react";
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
  async function start(mode: "ready" | "later") {
    if (opening) return;
    setOpening(true);
    setError("");
    try {
      const model =
        mode === "ready" &&
        selected &&
        getDefaultProviderInstanceModel(providers, selected.instanceId);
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
      data-messenger=""
      className="relative h-dvh min-h-0 overflow-hidden"
    >
      {isElectron && <WorkspacePageHeader className="absolute inset-x-0 top-0" electron />}
      {choosing && (
        <button
          type="button"
          className="messenger-icon absolute top-3 start-(--workspace-controls-left) z-10"
          aria-label={gt("Back")}
          onClick={() => setChoosing(false)}
        >
          <ArrowLeftIcon size={18} />
        </button>
      )}
      <div className="flex min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both bg-(--chat-wall) p-5.5">
        <section
          className="m-auto flex w-full max-w-[376px] flex-col items-center text-center"
          data-testid="meet-loopy"
        >
          <BotAvatar avatar={existing?.avatar ?? starters.loopy.avatar} size={choosing ? 52 : 66} />
          <h1 className="messenger-welcome-title text-balance">{title}</h1>
          <p className="mt-2.5 mb-[27px] text-chat/normal text-pretty text-(--chat-sub)">
            {choosing
              ? gt("You can change this for each bot later.")
              : gt("A bot for your day. An agent for your code.")}
          </p>
          <div className="flex w-full max-w-[290px] flex-col items-center">
            {choosing && (
              <div className="mb-4 w-full rounded-2xl bg-(--chat-tile) p-1.5">
                {ready.map((entry) => {
                  const Icon =
                    entry.driverKind === "claudeAgent"
                      ? SunIcon
                      : entry.driverKind === "grok"
                        ? GlobeIcon
                        : CodeXmlIcon;
                  return (
                    <button
                      key={entry.instanceId}
                      type="button"
                      className="flex min-h-[41px] w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-caption hover:bg-(--chat-hover) aria-pressed:bg-(--chat-hover)"
                      aria-pressed={selected === entry}
                      onClick={() => pick(entry.instanceId)}
                    >
                      <Icon size={19} />
                      <span className="min-w-0 flex-1 truncate">{entry.displayName}</span>
                      {selected === entry && <CheckIcon size={16} />}
                    </button>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              className="messenger-solid min-h-10 w-full text-sm"
              disabled={opening}
              onClick={() => (!existing && !selected ? setup() : void start("ready"))}
            >
              {existing
                ? gt("Open chat")
                : selected
                  ? choosing
                    ? gt("Continue with {provider}", { provider: selected.displayName })
                    : gt("Get started")
                  : gt("Set up a provider")}
            </button>
            {!existing &&
              (selected && !choosing ? (
                <button
                  type="button"
                  className="mt-2.5 inline-flex min-h-[33px] cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 text-caption text-(--chat-faint) hover:bg-(--chat-hover) hover:text-foreground"
                  disabled={opening}
                  onClick={() => setChoosing(true)}
                >
                  {gt("Using {provider} · Change", { provider: selected.displayName })}
                  <ChevronRightIcon size={13} />
                </button>
              ) : (
                <button
                  type="button"
                  className="mt-2 min-h-[34px] cursor-pointer rounded-full px-3.5 text-caption text-(--chat-sub) hover:bg-(--chat-hover)"
                  disabled={opening}
                  onClick={() => void start("later")}
                >
                  {gt("Set up later")}
                </button>
              ))}
            {(choosing || existing) && (
              <button
                type="button"
                className="mt-[18px] cursor-pointer text-xs text-(--chat-faint) hover:underline"
                disabled={opening}
                onClick={setup}
              >
                {gt("Providers and project import")}
              </button>
            )}
            {(error || write.error) && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {error || write.error}
              </p>
            )}
          </div>
        </section>
      </div>
    </SidebarInset>
  );
}
