import { useAtomValue } from "@effect/atom-react";
import {
  MAX_TEAM_EXCERPTS,
  MAX_TEAM_QUESTION_LENGTH,
  type EnvironmentId,
  type TeamJob,
  type TeamStep,
  type Teammate,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { LockKeyholeIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { randomUUID } from "~/lib/utils";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { MemberNoteDialog } from "./MemberNoteDialog";
import { SideReview, useSharedNotice } from "./SideReview";
import { SideActions } from "./SideActions";
import { SideComposer, SideLog, useSideScroll } from "./SideControls";

const Draft = Schema.NullOr(
  Schema.Struct({
    id: Schema.String.check(Schema.isUUID()),
    text: Schema.String.check(Schema.isMaxLength(MAX_TEAM_QUESTION_LENGTH)),
    includeResult: Schema.Boolean,
  }),
);

export function TeamDiscussion({
  environmentId,
  job,
  member,
  step,
  label,
  brief,
  destination,
}: {
  environmentId: EnvironmentId;
  job: TeamJob;
  member: Teammate;
  step: TeamStep;
  label: string;
  brief: string;
  destination: string;
}) {
  const gt = useGT();
  const host = useEnvironment(environmentId);
  const { id: jobId, model } = job.request;
  const target = { jobId, memberId: member.id, fingerprint: job.plan.fingerprint };
  const allowed = useAtomValue(serverEnvironment.botsTeamQuestion.permissionAtom(environmentId));
  const enabled =
    allowed &&
    host?.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.botTeamQuestions;
  const feed = useEnvironmentQuery(
    enabled ? serverEnvironment.botsTeamQuestions({ environmentId, input: target }) : null,
  );
  const ask = useAtomCommand(serverEnvironment.botsTeamQuestion, { reportFailure: false });
  const [saved, save] = useLocalStorage(
    `loopy:team-question:${JSON.stringify([environmentId, target])}`,
    null,
    Draft,
  );
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const scroll = useSideScroll();
  const lead = job.plan.leadName;
  const [details, setDetails] = useState(false);
  const { announce, notice: shareNotice } = useSharedNotice(lead);
  const [selection, select] = useState<{ id: string; text: string } | null>(null);
  const [bookmark, setBookmark] = useState<string | null>(null);
  const canSave = useAtomValue(serverEnvironment.botsWrite.permissionAtom(environmentId));
  const canShare = useAtomValue(serverEnvironment.botsTeamAction.permissionAtom(environmentId));
  const shareable = canShare && (job.excerpts?.length ?? 0) < MAX_TEAM_EXCERPTS;
  const messages = enabled && feed.isSuccess && !feed.error ? feed.data : null;
  const draft = messages?.some((message) => message.id === saved?.id) ? null : saved;
  const latest = messages?.at(-1);
  const ready = !!messages && latest?.status !== "asking" && !sending;
  const includeResult = draft?.includeResult ?? !!step.result;
  function edit(text: string) {
    setFailed(false);
    save(text ? { id: randomUUID(), text, includeResult } : null);
  }
  const notice = includeResult
    ? gt("Questions only. {model} gets the brief and result.", { model: model.model })
    : gt("Questions only. {model} gets the brief.", { model: model.model });
  async function send(value: typeof draft) {
    if (!ready || !value?.text.trim()) return;
    scroll.resume();
    setSending(true);
    setFailed(false);
    const result = await ask({
      environmentId,
      input: { target, ...value, text: value.text.trim() },
    });
    setSending(false);
    if (result._tag === "Success") save((current) => (current?.id === value.id ? null : current));
    else setFailed(true);
  }
  return (
    <>
      <SideLog
        scroll={scroll}
        label={label}
        latest={latest ? `${latest.id}:${latest.status}` : step.phase}
      >
        <div className="side-bubble" dir="auto">
          {step.result ?? brief}
        </div>
        {messages?.map((message) => (
          <Fragment key={message.id}>
            <div className="side-bubble side-mine" dir="auto">
              {message.text}
            </div>
            {message.answer ? (
              <>
                <div className="side-bubble" dir="auto">
                  {message.answer}
                </div>
                <SideActions
                  lead={lead}
                  name={member.name}
                  shared={
                    !!job.excerpts?.some(
                      (excerpt) => excerpt.id === message.id && excerpt.memberId === member.id,
                    )
                  }
                  disabled={!ready}
                  share={
                    shareable ? () => select({ id: message.id, text: message.answer! }) : undefined
                  }
                  save={canSave ? () => setBookmark(message.answer) : undefined}
                />
              </>
            ) : (
              <div className="side-receipt">
                {message.status === "asking"
                  ? gt("Pending")
                  : message.status === "interrupted"
                    ? gt("Interrupted")
                    : gt("Could not send message.")}
              </div>
            )}
          </Fragment>
        ))}
      </SideLog>
      {shareNotice}
      {messages && canSave && bookmark && (
        <MemberNoteDialog
          environmentId={environmentId}
          lead={lead}
          member={member}
          projectId={job.request.projectId}
          initial={bookmark}
          close={() => setBookmark(null)}
        />
      )}
      {messages && selection && shareable && (
        <SideReview
          environmentId={environmentId}
          target={{ question: target, leadId: job.request.lead.id }}
          lead={lead}
          name={member.name}
          destination={destination}
          selection={selection}
          announce={announce}
          close={() => select(null)}
        />
      )}
      {messages && (
        <div className="side-footer">
          {!messages.length && !draft && ready && (
            <div className="side-hints">
              {[
                member.kind === "coding" ? gt("What did you find?") : gt("Can I see the draft?"),
                gt("What can you access?"),
              ].map((text) => (
                <button
                  key={text}
                  type="button"
                  aria-description={notice}
                  onClick={() => void send({ id: randomUUID(), text, includeResult })}
                >
                  {text}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="side-notice cursor-pointer text-start"
            aria-description={notice}
            aria-expanded={details}
            onClick={() => setDetails(!details)}
          >
            <LockKeyholeIcon size={12} className="shrink-0" />
            <span>{gt("{name} gets the result. This chat stays here.", { name: lead })}</span>
          </button>
          {details && (
            <p className="side-receipt">
              {notice} · {job.plan.host}
            </p>
          )}
          {failed && (
            <p role="alert" className="side-receipt">
              {gt("This request changed or is no longer available. Review the current result.")}
            </p>
          )}
          <SideComposer
            name={member.name}
            text={draft?.text ?? ""}
            edit={edit}
            send={() => void send(draft)}
            ready={ready}
            maxLength={MAX_TEAM_QUESTION_LENGTH}
          />
        </div>
      )}
    </>
  );
}
