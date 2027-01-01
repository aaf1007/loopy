import type { BotDirectory, BotSummary, BriefSource, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlugIcon, PlusIcon } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { ChatBrief, type Preview } from "./ChatBrief";
import { googleSourcesFor, useBriefAccess } from "./useBriefAccess";
import { LeadActions } from "./TeamFollowUps";
import { AppMark } from "./AppMark";
import { openBotPanel, showAppCatalog, startCodingProject } from "./botPanel";

type Props = {
  thread: ScopedThreadRef;
  bot: BotSummary;
  directory: BotDirectory;
  ask: (() => void) | undefined;
  onResearch: (() => void) | null | undefined;
  reviewInInbox: ComponentProps<typeof LeadActions>["reviewInInbox"];
  receipt: ReactNode;
  start: (text: string) => void;
};

export function ChatWelcome(props: Props) {
  const { thread, bot } = props;
  const { access } = useBriefAccess(thread.environmentId, "quick");
  const grant = access?.google;
  const version = grant && !grant.unavailable ? grant.version : undefined;
  const sources = version
    ? googleSourcesFor(access, bot.id).filter((source) => !source.denied)
    : [];
  const scope = sources.map(({ key, revision, account, mail }) => [
    key,
    revision,
    account,
    mail?.find((item) => item.id === bot.id),
  ]);
  return (
    <Welcome
      {...props}
      key={JSON.stringify([
        thread.environmentId,
        thread.threadId,
        bot.id,
        bot.revision,
        version,
        scope,
      ])}
      version={version}
      sources={sources}
    />
  );
}

function Welcome({
  thread,
  bot,
  directory,
  ask,
  onResearch,
  start,
  reviewInInbox,
  receipt,
  version,
  sources,
}: Props & {
  version: string | undefined;
  sources: readonly BriefSource[];
}) {
  const gt = useGT();
  const { environmentId } = thread;
  const [preview, show] = useState<Preview | null>(null);
  const read = useAtomCommand(serverEnvironment.botsBriefApps, { reportFailure: false });
  const inbox = sources.find((item) => item.kind === "mail");
  const calendar = sources.find((item) => item.kind === "calendar");
  async function check(source: BriefSource) {
    if (!version || preview?.pending) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const request = { source, zone, pending: true, result: null };
    show(request);
    const { key, revision } = source;
    const reply = await read({
      environmentId,
      input: {
        id: bot.id,
        revision: bot.revision,
        sources: [{ key, revision }],
        timeZone: zone,
        previewGoogleVersion: version,
      },
    });
    const result =
      reply._tag === "Success" && reply.value.googleVersion === version ? reply.value : null;
    show((current) => (current === request ? { ...request, pending: false, result } : current));
  }
  if (receipt && !preview) return <div className="mt-3.5">{receipt}</div>;
  if (preview)
    return (
      <ChatBrief
        preview={preview}
        receipt={receipt}
        lead={bot}
        environmentId={environmentId}
        onDraft={(entry, draft) =>
          show((current) => {
            if (!current?.result || current.result.entries !== preview.result?.entries)
              return current;
            const drafts = current.result.drafts.filter(
              (item) => item.entry !== entry.id || item.source.key !== entry.source,
            );
            return {
              ...current,
              result: { ...current.result, drafts: draft ? [draft, ...drafts] : drafts },
            };
          })
        }
        actions={
          <LeadActions
            environmentId={environmentId}
            lead={bot}
            directory={directory}
            ask={ask}
            reviewInInbox={reviewInInbox}
            hasReceipt={!!receipt}
          />
        }
        back={() => show(null)}
        refresh={() => void check(preview.source)}
      />
    );
  const plan = gt("Help me plan my week");
  const research = gt("Help me research something");
  const choices = [
    ...(inbox ? [{ label: gt("Summarize my inbox"), choose: () => void check(inbox) }] : []),
    ...(calendar
      ? [{ label: gt("What’s on my calendar?"), choose: () => void check(calendar) }]
      : []),
    { label: plan, choose: () => start(plan) },
    ...(!inbox
      ? [{ label: research, choose: onResearch === undefined ? () => start(research) : onResearch }]
      : []),
    {
      label: gt("Start a coding project"),
      choose: () => startCodingProject(environmentId, directory),
    },
  ];
  return (
    <section
      className="flex flex-col items-start chat-welcome gap-1.75 text-(--chat-ink)"
      aria-label={bot.name}
    >
      <div data-chat-stamp className="-mb-1.75 w-full text-center text-xs">
        {gt("Today")}
      </div>
      <p className="max-w-(--chat-limit) bg-(--chat-tile) text-pretty wrap-anywhere">
        {gt("Hi, I’m {name}. What can I take off your plate?", { name: bot.name })}
      </p>
      <div className="chat-starters w-[min(88%,490px)] bg-(--chat-tile) px-2.75 pt-3.75 pb-2.5 @max-[30rem]/messenger:w-full">
        <strong className="mx-1 mb-2.25 block">{gt("Where should we start?")}</strong>
        {choices.map(({ label, choose }, i) => (
          <button
            type="button"
            className="flex min-h-10 w-full cursor-pointer items-center gap-2.5 px-1.25 py-1.5 text-start hover:bg-(--chat-hover)"
            key={label}
            disabled={!choose}
            onClick={choose ?? undefined}
          >
            <span
              className="grid size-5.5 shrink-0 place-items-center bg-(--chat-hover) text-xs text-(--chat-sub)"
              aria-hidden="true"
            >
              {String.fromCharCode(65 + i)}
            </span>
            {label}
          </button>
        ))}
      </div>
      <div className="chat-welcome-actions flex flex-wrap items-center gap-2.25 *:flex *:min-h-7.25 *:cursor-pointer *:items-center *:gap-1.75 *:rounded-full *:bg-(--chat-field) *:px-2.75 *:py-1.25 *:text-xs *:hover:bg-(--chat-press)">
        <button type="button" onClick={showAppCatalog}>
          {inbox ? <PlugIcon size={15} /> : <AppMark app="gmail" size={15} />}
          {inbox ? gt("Manage apps") : gt("Connect apps")}
        </button>
        <button type="button" onClick={() => openBotPanel({ environmentId })}>
          <PlusIcon size={14} />
          {gt("Create a bot or agent")}
        </button>
      </div>
    </section>
  );
}
