import { useAtomValue } from "@effect/atom-react";
import {
  sideExcerpt,
  type SideExchange,
  type Teammate,
  type AssignmentChat,
  type RunId,
} from "@t3tools/contracts";
import { sideComposer, sideRequest, type SideDraft } from "@t3tools/client-runtime/assignment-chat";
import { useGT } from "gt-react";
import { CornerUpRightIcon, FlaskConicalIcon, LockKeyholeIcon, PlayIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { useResumeAssignment } from "./useResumeAssignment";
import { randomUUID } from "~/lib/utils";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

import { useOpenAssignment, type TeamChat } from "./chatDock";
import { MemberNoteDialog } from "./MemberNoteDialog";
import { useSideDraft } from "./sideDraft";
import { SideActions } from "./SideActions";
import { SideLog, SideComposer, useSideScroll } from "./SideControls";
import { SideReview, useSharedNotice } from "./SideReview";

const extraCheck = "Check another edge case";
function exchangeStatus({ reply, check, action }: SideExchange, gt: ReturnType<typeof useGT>) {
  if (!reply) return gt("Pending");
  switch (reply.type) {
    case "sent":
      return check
        ? gt("Follow-up started in a separate working copy.")
        : gt("Check sent to this assignment.");
    case "unavailable":
      if (reply.reason === "checkout")
        return gt("I couldn’t verify this working copy. Check the branch before trying again.");
      return action === "guide"
        ? gt("No work changed. Share this request with the lead to review it.")
        : gt("No progress to show yet.");
    case "review":
      return gt("No work changed. Share this request with the lead to review it.");
    case "interrupted":
      return gt("Delivery unconfirmed. Check the assignment before trying again.");
    case "failed":
      return gt("Could not send message.");
    case "progress":
      return gt("Recorded progress");
    case "answer":
      return null;
  }
}
function Exchange({ message }: { message: SideExchange }) {
  const gt = useGT();
  const { reply } = message;
  const status = exchangeStatus(message, gt);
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
  blocked,
}: {
  blocked: boolean;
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
  const { announce, notice: shareNotice } = useSharedNotice(lead);
  const [selection, select] = useState<{ id: string; text: string } | null>(null);
  const [bookmark, setBookmark] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [failed, setFailed] = useState(false);
  const scroll = useSideScroll();
  const messages = feed.data?.messages ?? [];
  const access = feed.data?.access;
  const composer = sideComposer({ access, messages, draft, paused: !!pausedRunId, canCheck });
  const { turn, check, text, offerCheck, offerFollowUp } = composer;
  const readOnly = blocked || !allowed || access?.mode === "archived";
  const ready = !!access && !readOnly && !feed.error && !posting;
  function edit(value: string) {
    setFailed(false);
    save(composer.edit(value, randomUUID()));
  }
  async function send(value: SideDraft) {
    if (!ready || !value?.text.trim()) return;
    const request = sideRequest(target, value, canCheck);
    setPosting(true);
    setFailed(false);
    scroll.resume();
    const result =
      request.kind === "check"
        ? await startCheck({ environmentId, input: request.input })
        : await post({ environmentId, input: request.input });
    setPosting(false);
    if (result._tag === "Success") save((current) => (current?.id === value.id ? null : current));
    else setFailed(true);
  }
  const latest = messages.at(-1);
  const canResume = ready && pausedRunId && member && restart.allowed;
  const question = check ? gt("What did you leave untested?") : gt("What have you found?");
  return (
    <>
      <SideLog
        scroll={scroll}
        label={label}
        latest={latest ? `${latest.id}:${latest.reply?.type}` : opening}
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
                <SideActions
                  lead={lead}
                  name={member?.name ?? name}
                  shared={message.shared === true}
                  disabled={!ready}
                  share={() => select({ id: message.id, text: excerpt })}
                  save={member && canSave ? () => setBookmark(excerpt) : undefined}
                />
              )}
            </Fragment>
          );
        })}
      </SideLog>
      {shareNotice}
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
          announce={announce}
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
          <SideComposer
            name={name}
            text={text}
            maxLength={1600}
            edit={edit}
            ready={ready}
            send={() => void send(draft)}
          />
        </div>
      )}
    </>
  );
}
