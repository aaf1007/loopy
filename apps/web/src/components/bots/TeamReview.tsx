import { useAtomValue } from "@effect/atom-react";
import {
  numberedSources,
  type EnvironmentId,
  type ProjectId,
  type TeamPreview,
  type TeamRequest,
} from "@t3tools/contracts";
import { pickModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { useImplementationReviewers } from "~/implementationReviewers";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";

export function TeamModelPicker({
  environmentId,
  projectId,
  model,
  choose,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  model: TeamRequest["model"] | null;
  choose: (model: TeamRequest["model"] | null) => void;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const reviewers = useImplementationReviewers({
    environmentId,
    projectId,
    settings,
    providers,
    selection: model,
  });
  const first = reviewers.entries[0];
  if (!first)
    return (
      <p className="messenger-note" role="status">
        {gt(
          "To work without tools, the team needs Claude Agent or a text generator. Set one up in Settings → Providers.",
        )}
      </p>
    );

  return (
    <ProviderModelPicker
      environmentId={environmentId}
      activeInstanceId={model?.instanceId ?? first.instanceId}
      model={model?.model ?? ""}
      lockedProvider={null}
      instanceEntries={reviewers.entries}
      modelOptionsByInstance={reviewers.modelOptions}
      isComposerOwned={false}
      triggerAriaLabel={gt("Choose a model")}
      triggerSuffix={<ChevronDownIcon size={14} className="shrink-0 text-(--chat-sub)" />}
      triggerClassName="h-10 w-full text-start max-w-none sm:max-w-none bg-(--chat-field) rounded-xl px-3 text-sm font-normal text-(--chat-ink)"
      {...(!model && { triggerLabel: gt("Choose a model") })}
      getModelDisabledReason={reviewers.disabledReason}
      onInstanceModelChange={(instanceId, name) => {
        const approved = reviewers.approve(pickModelSelection(model, instanceId, name));
        choose(
          approved.destination
            ? { instanceId, model: approved.model, destination: approved.destination }
            : null,
        );
      }}
    />
  );
}

export function TeamReview({ request, preview }: { request: TeamRequest; preview: TeamPreview }) {
  const gt = useGT();
  const { plan, files } = preview;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div>
        <p className="font-medium wrap-anywhere" dir="auto">
          {request.model.model} · {plan.host} ({request.model.destination.slice(0, 8)})
        </p>
        {request.research ? (
          <p className="messenger-note">
            {gt("One model request. {name} saves the question, sources and answer in Home.", {
              name: plan.leadName,
            })}
          </p>
        ) : (
          <p className="messenger-note">
            {gt(
              "Up to {count} model calls. {name} gets the briefs and replies for review. No tools, file edits or sends.",
              { count: plan.members.length + 1, name: plan.leadName },
            )}
          </p>
        )}
      </div>
      {request.research && (
        <>
          <p className="font-medium whitespace-pre-wrap wrap-anywhere" dir="auto">
            {request.briefs[0]?.text}
          </p>
          {numberedSources(request.research).map(({ title, text, label }) => (
            <div key={label} className="rounded-xl bg-(--chat-field) p-3 wrap-anywhere">
              <strong>
                {label} <bdi>{title}</bdi>
              </strong>
              <p
                className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap select-text"
                tabIndex={0}
                dir="auto"
              >
                {text}
              </p>
            </div>
          ))}
        </>
      )}
      {plan.members.map((member) => {
        const excerpt = files.find((file) => file.memberId === member.id);
        const brief = request.briefs.find((brief) => brief.member.id === member.id);
        return (
          <div key={member.id} className="rounded-xl bg-(--chat-field) p-3 wrap-anywhere">
            <p className="font-medium" dir="auto">
              {member.name} · {member.role}
            </p>
            <p className="mt-1 whitespace-pre-wrap" dir="auto">
              {brief?.text}
            </p>
            {excerpt && (
              <details className="mt-2">
                <summary className="messenger-note cursor-pointer">
                  {plan.projectTitle} · {plan.sourceRevision?.slice(0, 9)} · {member.file}
                </summary>
                <pre
                  dir="auto"
                  className="mt-2 max-h-56 overflow-auto text-xs whitespace-pre-wrap select-text"
                  tabIndex={0}
                >
                  {excerpt.text}
                </pre>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}
