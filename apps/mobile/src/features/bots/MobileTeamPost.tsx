import { researchResult } from "@t3tools/client-runtime/bot-jobs";
import { teamJobActive, type EnvironmentId, type TeamItem, type TeamJob } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useEnvironmentServerConfig } from "../../state/entities";
import { MobileTeamDraft } from "./MobileTeamDraft";
import { serverEnvironment } from "../../state/server";
import { ChatBubble } from "./ChatBubble";
import { Disclosure } from "./proof/CardParts";
import { useHostAction } from "./proof/useHostAction";

export function MobileTeamPost({
  environmentId,
  item,
  onRefresh,
}: {
  environmentId: EnvironmentId;
  item: TeamItem;
  onRefresh: () => void;
}) {
  const gt = useGT();
  const { run, pending } = useHostAction(
    environmentId,
    serverEnvironment.botsTeamAction,
    onRefresh,
  );
  const canReply =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.botTeamReplies;
  const [failed, setFailed] = useState(false);
  const active = item.phase === "restricted" ? item.active : teamJobActive(item);
  const stop = async () => {
    const id = item.phase === "restricted" ? item.id : item.request.id;
    const result = await run({ action: "stop", id });
    if (result) setFailed(result._tag === "Failure");
  };
  return (
    <View className="my-2 w-full gap-1.5">
      {item.phase === "restricted" ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {active
            ? gt("Worker details are hidden. You can still stop this worker.")
            : gt("Result hidden. Bot or project access changed. Start a new request if needed.")}
        </Text>
      ) : (
        <Exchange job={item} />
      )}
      {canReply &&
        (item.phase === "completed" || item.phase === "partial") &&
        !item.request.research &&
        item.request.threadId === null &&
        item.replyDraft && (
          <MobileTeamDraft
            key={item.replyDraft.revision}
            environmentId={environmentId}
            id={item.request.id}
            fingerprint={item.plan.fingerprint}
            draft={item.replyDraft}
            onRefresh={onRefresh}
          />
        )}
      {active ? (
        <View className="self-start">
          <Button
            label={
              item.phase !== "restricted" && item.request.research ? gt("Stop") : gt("Stop all")
            }
            loading={pending}
            size="inline"
            tone="outline"
            onPress={() => void stop()}
          />
          {failed && <Text accessibilityRole="alert">{gt("Could not stop subagent")}</Text>}
        </View>
      ) : null}
    </View>
  );
}

function Exchange({ job }: { job: TeamJob }) {
  const gt = useGT();
  const { plan, request, phase } = job;
  const study = researchResult(job);
  if (request.research && !study) return null;
  const status = {
    running: study?.queued ? gt("Queued") : gt("Working"),
    reviewing: gt("Checking results"),
    completed: gt("Finished"),
    stopped: gt("Stopped"),
    interrupted: gt("Interrupted"),
    partial: gt("Partial results"),
    failed: study
      ? gt("No answer with valid citations. Check the model and sources before trying again.")
      : gt("Failed"),
  }[phase];
  const details = (
    <Text textRole="footnote" className="text-foreground-muted">
      {plan.leadName} · {request.model.model} · {plan.host}
    </Text>
  );
  if (study) {
    const { question, answer, sources, cited } = study;
    return (
      <>
        <ChatBubble text={question} mine />
        <ChatBubble text={answer ?? status} />
        <Disclosure
          label={
            answer && sources.length > 1
              ? gt("{used} of {total} sources cited", { used: cited, total: sources.length })
              : gt("Sources")
          }
        >
          {details}
          {sources.map(({ label, title, text, cited }) => (
            <View className="gap-1 py-1.5" key={label}>
              <Text className="font-t3-medium">
                {label} {title}
                {answer && !cited ? (
                  <Text className="text-foreground-muted"> · {gt("Not cited")}</Text>
                ) : null}
              </Text>
              <Text selectable>{text}</Text>
            </View>
          ))}
        </Disclosure>
      </>
    );
  }
  const names = plan.members.map((m) => m.name).join(", ");
  const progress = {
    queued: gt("Queued"),
    running: gt("Working"),
    completed: gt("Finished"),
    stopped: gt("Stopped"),
    failed: gt("Failed"),
  };
  return (
    <>
      <ChatBubble text={gt("Ask {names} to work on this.", { names })} mine />
      <ChatBubble text={job.review ?? status} />
      <Disclosure label={gt("Team")}>
        {details}
        {plan.projectTitle && (
          <Text>
            {plan.projectTitle}
            {plan.sourceRevision && ` · ${plan.sourceRevision.slice(0, 7)}`}
          </Text>
        )}
        {plan.members.map((member) => {
          const brief = request.briefs.find((b) => b.member.id === member.id);
          const step = job.steps.find((s) => s.memberId === member.id);
          return (
            <View key={member.id} className="gap-1 py-1.5">
              <Text className="font-t3-medium">
                {member.name}
                {member.file && ` · ${member.file}`}
              </Text>
              <Text selectable className="text-foreground-muted">
                {brief?.text}
              </Text>
              <Text selectable>
                {step?.phase === "completed" && step.result
                  ? step.result
                  : step && progress[step.phase]}
              </Text>
            </View>
          );
        })}
      </Disclosure>
    </>
  );
}
