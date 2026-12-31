import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { turnChanges, turnDiffSections } from "@t3tools/client-runtime/state/thread-repositories";
import { commandsByRun, summarizeChecks } from "@t3tools/client-runtime/work-log/test-commands";
import type { BotIdentity } from "@t3tools/client-runtime/bot-jobs";
import type { RunId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { FileDiffIcon, GitBranchIcon, MonitorIcon, TerminalSquareIcon, XIcon } from "lucide-react";
import { useState, type Ref } from "react";
import { isStrayEscape } from "~/lib/escapeKey";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { useAssistantMessageText } from "~/state/entities";
import { ChatComparison, comparisonFrames } from "./ChatComparison";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { useCheckpointDiff } from "~/state/queries";
import type { TurnDiffSummary } from "../../types";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { BotAvatar } from "./BotAvatar";
import { WorkspaceEmpty } from "./WorkspaceEmpty";
import { WorkspaceTests } from "./WorkspaceTests";
import { TestSummary } from "./ChatResult";
import { closeChatPanel, type TeamChat } from "./chatDock";
import { WorkspacePatch } from "./WorkspacePatch";

export type Workspace = {
  agent: BotIdentity;
  cwd: string | undefined;
  expand: (preview: ExpandedImagePreview) => void;
  branch: string | null;
  host: string | undefined;
  separate: boolean;
  items: ThreadStructure["visibleTurnItems"];
  runs: ReadonlyArray<Pick<ThreadStructure["runs"][number], "id" | "threadId" | "status">>;
  summaries: ReadonlyArray<TurnDiffSummary>;
  open: (id?: RunId) => void;
  terminal?: () => void;
};

export function ChatWorkspace({
  data,
  conversation,
  overlay,
  selected,
  close,
}: {
  data: Workspace;
  conversation: TeamChat;
  overlay: boolean;
  selected: RunId | undefined;
  close: Ref<HTMLButtonElement>;
}) {
  const gt = useGT();
  const {
    ref: { threadId, environmentId },
    projectName,
    title,
  } = conversation;
  const { runs, summaries, items, agent, terminal, branch, host } = data;
  const [tests, setTests] = useState(false);
  const access = useFilesystemReadAccess(environmentId, useMessages());
  const { canReadFiles } = access;
  const run = runs.findLast(
    (item) => item.threadId === threadId && (!selected || selected === item.id),
  );
  const turn = run && summaries.find((item) => item.runId === run.id);
  const ready =
    turn &&
    (turn.status === "ready" ||
      (turn.status === "missing" && !!turn.repositories?.length && !turn.files.length));
  const totals = ready ? turnChanges(turn).totals : null;
  const diff = useCheckpointDiff(
    {
      environmentId,
      threadId,
      fromTurnCount: turn ? Math.max(0, turn.checkpointTurnCount - 1) : null,
      toTurnCount: turn?.checkpointTurnCount ?? null,
      ignoreWhitespace: false,
      cacheScope: turn ? `turn:${turn.runId}` : null,
    },
    { enabled: !tests && canReadFiles && !!totals?.count },
  );
  const commands = run && commandsByRun(items, threadId, run.id).get(run.id);
  const checks = commands && run?.status === "completed" && summarizeChecks(commands);
  const message =
    canReadFiles && totals?.count && run?.status === "completed" && turn?.assistantMessageId
      ? items.find(
          ({ item, visibility, sourceThreadId }) =>
            visibility === "local" &&
            sourceThreadId === threadId &&
            item.threadId === threadId &&
            item.runId === run.id &&
            item.type === "assistant_message" &&
            !item.streaming &&
            item.messageId === turn.assistantMessageId,
        )
      : undefined;
  const text = useAssistantMessageText(conversation.ref, message?.item.id);
  const comparison = text && comparisonFrames(text, data.cwd);
  const label = projectName ? gt("{project} workspace", { project: projectName }) : gt("Workspace");
  const open = () => data.open(selected ?? turn?.runId);
  return (
    <aside
      data-chat-panel="workspace"
      data-overlay={overlay || undefined}
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || isStrayEscape(event.nativeEvent))
          return;
        event.stopPropagation();
        event.preventDefault();
        closeChatPanel();
      }}
    >
      <div className="messenger-panel-bar">
        <strong className="flex-1 truncate">{label}</strong>
        {terminal && (
          <button
            type="button"
            className="messenger-icon panel-back"
            aria-label={gt("Toggle terminal drawer")}
            onClick={terminal}
          >
            <TerminalSquareIcon size={16} />
          </button>
        )}
        <button
          type="button"
          ref={close}
          className="messenger-icon"
          aria-label={gt("Close workspace")}
          onClick={closeChatPanel}
        >
          <XIcon size={17} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5 pb-6">
        <h2 className="mb-2.25 wrap-anywhere">{title}</h2>
        <div className="mb-4.5 flex items-center gap-1.5 text-xs text-(--chat-sub)">
          <BotAvatar avatar={agent} size={17} />
          <span className="truncate">{agent.name}</span>
          {branch && (
            <>
              · <GitBranchIcon size={14} />
              <Tooltip>
                <TooltipTrigger render={<bdi className="truncate" />}>{branch}</TooltipTrigger>
                <TooltipPopup>{branch}</TooltipPopup>
              </Tooltip>
            </>
          )}
        </div>
        <div className="messenger-segments">
          <button type="button" aria-pressed={!tests} onClick={() => setTests(false)}>
            {gt("Changes")}
          </button>
          <button type="button" aria-pressed={tests} onClick={() => setTests(true)}>
            {gt("Tests")}
          </button>
        </div>
        <div key={run?.id} className="mt-5 flex flex-col gap-2.75 text-caption">
          {tests ? (
            <WorkspaceTests
              {...{ items, threadId, environmentId }}
              completed={run?.status === "completed"}
              {...(conversation.projectId &&
                projectName && {
                  destination: {
                    agent,
                    projectId: conversation.projectId,
                    project: projectName,
                    chat: conversation.ref,
                  },
                })}
              runId={run?.id ?? null}
              selected={!!selected}
            />
          ) : !canReadFiles ? (
            <p role="status" className="px-3 py-5 text-center text-(--chat-sub)">
              {access.isPending
                ? gt("Checking file access...")
                : (access.error ?? gt("This connection cannot read local diffs."))}
            </p>
          ) : totals?.count ? (
            <>
              <div className="flex flex-wrap items-center gap-2 px-0.75">
                <button
                  type="button"
                  onClick={open}
                  className="cursor-pointer font-bold hover:underline"
                >
                  <span className="sr-only">{gt("Review changes")} </span>
                  {gt("{count, plural, one {# file changed} other {# files changed}}", {
                    count: totals.count,
                  })}
                </button>
                <span dir="ltr">
                  <span className="text-(--chat-green)">+{totals.additions}</span>{" "}
                  <span className="text-(--chat-red)">−{totals.deletions}</span>
                </span>
                {checks && (
                  <button
                    type="button"
                    onClick={() => setTests(true)}
                    className="ms-auto cursor-pointer text-xs"
                  >
                    <TestSummary checks={checks} />
                  </button>
                )}
              </div>
              {diff.data && !diff.error ? (
                <WorkspacePatch
                  sections={turnDiffSections(diff.data, projectName ?? "")}
                  open={open}
                  count={totals.count}
                >
                  {comparison && (
                    <ChatComparison
                      key={run?.id}
                      workspace
                      threadRef={conversation.ref}
                      comparison={comparison}
                      onImageExpand={data.expand}
                      result={{
                        title: [projectName, title].filter(Boolean).join(" · "),
                        totals,
                        checks: checks || null,
                        open,
                      }}
                    />
                  )}
                </WorkspacePatch>
              ) : diff.error ? (
                <button type="button" onClick={open}>
                  {gt("Open diff")}
                </button>
              ) : (
                <span role="status">{gt("Loading diff…")}</span>
              )}
            </>
          ) : (
            <WorkspaceEmpty
              icon={
                <Tooltip>
                  <TooltipTrigger
                    aria-label={gt("Open diff")}
                    onClick={open}
                    className="cursor-pointer"
                  >
                    <FileDiffIcon size={23} />
                  </TooltipTrigger>
                  <TooltipPopup>{gt("Open diff")}</TooltipPopup>
                </Tooltip>
              }
              title={turn && !ready ? gt("The changes could not be read.") : gt("No changes yet")}
            >
              {turn && !ready
                ? gt("Diff file contents are unavailable for this selection.")
                : selected
                  ? gt("No net changes in this selection.")
                  : gt("Changes will appear here when {name} edits files in this chat.", {
                      name: agent.name,
                    })}
            </WorkspaceEmpty>
          )}
        </div>
        <div className="mt-5.5 flex items-center gap-1.75 text-xs text-(--chat-sub)">
          <MonitorIcon size={14} />
          {host && (
            <>
              <span className="truncate">{host}</span> ·{" "}
            </>
          )}
          {data.separate ? gt("Separate working copy") : gt("Shared checkout")}
        </div>
      </div>
    </aside>
  );
}
