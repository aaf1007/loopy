import { useAtomValue } from "@effect/atom-react";
import {
  sideExcerpt,
  type SideExchange,
  type Teammate,
  type AssignmentChat,
  type SideInput,
  type RunId,
} from "@t3tools/contracts";
import { sideMessageIntent } from "@t3tools/shared/sideMessage";
import { useGT } from "gt-react";
import {
  BookmarkIcon,
  CheckIcon,
  CornerUpRightIcon,
  ArrowUpIcon,
  FlaskConicalIcon,
  LockKeyholeIcon,
  PlayIcon,
} from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { useResumeAssignment } from "./useResumeAssignment";
import { randomUUID } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { useOpenAssignment, type TeamChat } from "./chatDock";
import { MemberNoteDialog } from "./MemberNoteDialog";
import { useSideDraft, type Draft } from "./sideDraft";
import { SideReview } from "./SideReview";

const extraCheck = "Check another edge case";
function Exchange({ message }: { message: SideExchange }) {
  const gt = useGT();
  const { reply } = message;
  const status = !reply
    ? gt("Pending")
    : reply.type === "sent"
      ? message.check
        ? gt("Follow-up started in a separate working copy.")
        : gt("Check sent to this assignment.")
      : reply.type === "review" || (reply.type === "unavailable" && message.action === "guide")
        ? gt("No work changed. Share this request with the lead to review it.")
        : reply.type === "interrupted"
          ? gt("Delivery unconfirmed. Check the assignment before trying again.")
          : reply.type === "failed"
            ? gt("Could not send message.")
            : reply.type === "unavailable"
              ? gt("No progress to show yet.")
              : reply.type === "progress"
                ? gt("Recorded progress")
                : null;
  return (
    <>
      <div className="side-bubble side-mine" dir="auto">
        {message.action === "guide" && message.text === extraCheck
          ? gt("Check another edge case")
          : message.text}
      </div>
      {status && <div className="side-receipt">{status}</div>}
      {reply && "text" in reply && (
        <div className="side-bubble" dir="auto">
          {reply.text}
        </div>
      )}
    </>
  );
}

export function SideConversation({
  target,
  member,
  conversation,
  lead,
  name,
  label,
  destination,
  opening,
  pausedRunId,
}: {
  pausedRunId: RunId | undefined;
  target: AssignmentChat;
  member: Teammate | undefined;
  conversation: TeamChat;
  lead: string;
  name: string;
  label: string;
  destination: string;
  opening: string;
}) {
  const gt = useGT();
  const { environmentId } = conversation.ref;
  const open = useOpenAssignment(conversation.ref);
  const restart = useResumeAssignment(environmentId);
  const canCheck = useAtomValue(serverEnvironment.botsSideCheck.permissionAtom(environmentId));
  const startCheck = useAtomCommand(serverEnvironment.botsSideCheck, { reportFailure: false });
  const allowed = useAtomValue(serverEnvironment.botsSidePost.permissionAtom(environmentId));
  const canSave = useAtomValue(serverEnvironment.botsWrite.permissionAtom(environmentId));
  const canShare = useAtomValue(serverEnvironment.botsSideShare.permissionAtom(environmentId));
  const feed = useEnvironmentQuery(
    allowed ? serverEnvironment.botsSideFeed({ environmentId, input: target }) : null,
  );
  const post = useAtomCommand(serverEnvironment.botsSidePost, { reportFailure: false });
  const [draft, save] = useSideDraft(environmentId, target);
  const [selection, select] = useState<{ id: string; text: string } | null>(null);
  const [bookmark, setBookmark] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [failed, setFailed] = useState(false);
  const follow = useRef(true);
  const messages = feed.data?.messages ?? [];
  const access = feed.data?.access;
  const sent = messages.some((message) => message.id === draft?.id);
  const text = sent ? "" : (draft?.text ?? "");
  const readOnly = !allowed || access?.mode === "archived";
  const ready = !!access && !readOnly && !feed.error && !posting;
  const turn = pausedRunId ? null : (access?.turn ?? null);
  const check = canCheck && !turn ? access?.check : undefined;
  function edit(value: string) {
    setFailed(false);
    const pin = draft && !sent ? draft : { turn, ...(check && { check }) };
    save(value ? { ...pin, id: randomUUID(), text: value } : null);
  }
  async function send(value: Draft) {
    if (!ready || !value?.text.trim()) return;
    const text = value.text.trim();
    const action = sideMessageIntent(text, target.assignment.member?.name);
    const input: SideInput = {
      id: value.id,
      text,
      action,
      ...(action === "guide" && value.turn ? { turn: value.turn } : {}),
    };
    setPosting(true);
    setFailed(false);
    follow.current = true;
    const result =
      action === "guide" && value.check && canCheck
        ? await startCheck({
            environmentId,
            input: { target, id: value.id, text, check: value.check },
          })
        : await post({ environmentId, input: { target, input } });
    setPosting(false);
    if (result._tag === "Success") save((current) => (current?.id === value.id ? null : current));
    else setFailed(true);
  }
  const latest = messages.at(-1);
  const offerCheck =
    turn &&
    !messages.some(
      (message) =>
        message.reply?.type === "sent" &&
        message.turn?.runId === turn.runId &&
        message.turn?.providerTurnId === turn.providerTurnId,
    );
  const offerFollowUp =
    check &&
    !messages.some(
      (message) =>
        message.check?.runId === check.runId &&
        (!message.reply || message.reply.type === "sent" || message.reply.type === "interrupted"),
    );
  const canResume = ready && pausedRunId && member && restart.allowed;
  const question = check ? gt("What did you leave untested?") : gt("What have you found?");
  return (
    <>
      <div
        className="side-log"
        role="log"
        aria-label={label}
        tabIndex={0}
        onScroll={(event) => {
          const node = event.currentTarget;
          follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 28;
        }}
      >
        <div className="side-bubble" dir="auto">
          {pausedRunId && !messages.length
            ? gt("I’m paused. My assignment was “{task}”", { task: opening })
            : opening}
        </div>
        {messages.map((message) => {
          const excerpt = sideExcerpt(message);
          const followUpId =
            message.reply?.type === "sent" && message.check && message.reply.taskId;
          const followUp =
            followUpId &&
            conversation.agents.find(
              (task) =>
                task.id === followUpId &&
                task.botAssignment?.lead.id === target.assignment.lead.id &&
                task.botAssignment.member?.id === target.assignment.member?.id &&
                task.botAssignment.projectId === target.assignment.projectId,
            );
          return (
            <Fragment key={message.id}>
              <Exchange message={message} />
              {followUp && (
                <div className="side-actions">
                  <button type="button" onClick={() => open(followUp)}>
                    <CornerUpRightIcon size={13} />
                    {gt("Open follow-up")}
                  </button>
                </div>
              )}
              {excerpt && !readOnly && canShare && (
                <div className="side-actions">
                  {message.shared ? (
                    <span role="status">
                      <CheckIcon size={13} />
                      {gt("Shared with {name}", { name: lead })}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={!ready}
                      onClick={() => select({ id: message.id, text: excerpt })}
                    >
                      <CornerUpRightIcon size={13} />
                      {gt("Share with {name}", { name: lead })}
                    </button>
                  )}
                  {member && canSave && (
                    <button
                      type="button"
                      disabled={!ready}
                      onClick={() => setBookmark(excerpt)}
                      aria-label={gt("Save a note for {name}", { name: member.name })}
                    >
                      <BookmarkIcon size={14} />
                    </button>
                  )}
                </div>
              )}
            </Fragment>
          );
        })}
        <div
          key={latest ? `${latest.id}:${latest.reply?.type}` : opening}
          ref={(end) => {
            const node = end?.parentElement;
            if (node && follow.current) node.scrollTop = node.scrollHeight;
          }}
        />
      </div>
      {member && bookmark && !readOnly && canSave && (
        <MemberNoteDialog
          environmentId={environmentId}
          lead={lead}
          member={member}
          projectId={target.assignment.projectId}
          initial={bookmark}
          close={() => setBookmark(null)}
        />
      )}
      {selection && !readOnly && canShare && (
        <SideReview
          environmentId={environmentId}
          target={target}
          lead={lead}
          name={name}
          destination={destination}
          selection={selection}
          close={() => select(null)}
        />
      )}
      {readOnly ? (
        <p className="messenger-note p-4">{gt("Archived")}</p>
      ) : (
        <div className="side-footer">
          {ready && (canResume || !messages.length || offerCheck || offerFollowUp) && !text && (
            <div className="side-hints">
              {canResume && (
                <button
                  type="button"
                  className="side-check"
                  disabled={restart.pending}
                  onClick={() => void restart.resume([{ target, pausedRunId }])}
                >
                  <PlayIcon size={14} />
                  {gt("Resume")}
                </button>
              )}
              {!canResume && (offerCheck || offerFollowUp) && (
                <button
                  type="button"
                  className="side-check"
                  onClick={() =>
                    void send({ id: randomUUID(), text: extraCheck, turn, ...(check && { check }) })
                  }
                >
                  <FlaskConicalIcon size={14} />
                  {offerFollowUp ? gt("Follow-up · Test edge case") : gt("Check another edge case")}
                </button>
              )}
              {!messages.length && (
                <button
                  type="button"
                  onClick={() => void send({ id: randomUUID(), text: question, turn })}
                >
                  {question}
                </button>
              )}
            </div>
          )}
          <div className="side-notice">
            <LockKeyholeIcon size={12} />
            <span>{gt("{name} gets the result. This chat stays here.", { name: lead })}</span>
          </div>
          {(failed || feed.error) && (
            <p role="alert" className="side-receipt">
              {failed ? gt("Could not send message.") : gt("Bot unavailable")}
            </p>
          )}
          <div className="side-input">
            <textarea
              rows={1}
              maxLength={1600}
              value={text}
              placeholder={gt("Message {name}…", { name })}
              aria-label={gt("Side message to {name}", { name })}
              onChange={(event) => edit(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.key !== "Enter" || event.shiftKey)
                  return;
                event.stopPropagation();
                event.preventDefault();
                if (text.trim()) void send(draft);
              }}
            />
            <button
              type="button"
              disabled={!text.trim() || !ready}
              aria-label={gt("Send message")}
              onClick={() => void send(draft)}
            >
              <ArrowUpIcon size={18} />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
