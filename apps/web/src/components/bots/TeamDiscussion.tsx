import { useAtomValue } from "@effect/atom-react";
import {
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
}: {
  environmentId: EnvironmentId;
  job: TeamJob;
  member: Teammate;
  step: TeamStep;
  label: string;
  brief: string;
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
  const messages = enabled && feed.isSuccess && !feed.error ? feed.data : null;
  const draft = messages?.some((message) => message.id === saved?.id) ? null : saved;
  const latest = messages?.at(-1);
  const ready = !!messages && latest?.status !== "asking" && !sending;
  const includeResult = draft?.includeResult ?? !!step.result;
  function edit(text: string) {
    setFailed(false);
    save(text ? { id: randomUUID(), text, includeResult } : null);
  }
  async function send() {
    if (!ready || !draft?.text.trim()) return;
    scroll.resume();
    setSending(true);
    setFailed(false);
    const result = await ask({
      environmentId,
      input: { target, ...draft, text: draft.text.trim() },
    });
    setSending(false);
    if (result._tag === "Success") save((current) => (current?.id === draft.id ? null : current));
    else setFailed(true);
  }
  return (
    <>
      <SideLog
        scroll={scroll}
        label={label}
        latest={latest ? `${latest.id}:${latest.status}` : step.phase}
      >
        <div className="side-bubble side-mine" dir="auto">
          {brief}
        </div>
        {step.result && (
          <div className="side-bubble" dir="auto">
            {step.result}
          </div>
        )}
        {messages?.map((message) => (
          <Fragment key={message.id}>
            <div className="side-bubble side-mine" dir="auto">
              {message.text}
            </div>
            {message.answer ? (
              <div className="side-bubble" dir="auto">
                {message.answer}
              </div>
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
      {messages && (
        <div className="side-footer">
          <div className="side-notice">
            <LockKeyholeIcon size={12} className="shrink-0" />
            <span>
              {includeResult
                ? gt("Questions only. {model} gets the brief and result.", { model: model.model })
                : gt("Questions only. {model} gets the brief.", { model: model.model })}
            </span>
          </div>
          {failed && (
            <p role="alert" className="side-receipt">
              {gt("This request changed or is no longer available. Review the current result.")}
            </p>
          )}
          <SideComposer
            name={member.name}
            text={draft?.text ?? ""}
            edit={edit}
            send={() => void send()}
            ready={ready}
            maxLength={MAX_TEAM_QUESTION_LENGTH}
          />
        </div>
      )}
    </>
  );
}
