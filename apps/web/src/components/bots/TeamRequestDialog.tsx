import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  BotSummary,
  ProjectId,
  ScopedThreadRef,
  TeamPreview,
  TeamRequest,
  Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { randomUUID } from "~/lib/utils";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { AgentProject, useAgentProject } from "./AgentProject";
import { ResearchEditor } from "./ResearchEditor";
import { TeamBriefEditor } from "./TeamBriefEditor";
import { TeamModelPicker, TeamReview } from "./TeamReview";

export function TeamRequestDialog({
  parent,
  lead,
  members,
  home,
  projectId,
  projectName,
  draft,
  revisit,
  research = false,
  close,
}: {
  parent: ScopedThreadRef;
  lead: BotSummary;
  members: readonly Teammate[];
  home: boolean;
  projectId: ProjectId | null;
  projectName: string | undefined;
  draft: boolean;
  research?: boolean;
  revisit?: Pick<TeamRequest, "briefs" | "projectId" | "research">;
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId, threadId } = parent;
  const target = useAgentProject(environmentId, home ? revisit?.projectId : null);
  const [proposal, setProposal] = useState<Omit<TeamRequest, "model"> | null>(null);
  const [paths, setPaths] = useState<Record<string, string>>(() =>
    Object.fromEntries((revisit?.briefs ?? []).map((b) => [b.member.id, b.file ?? ""])),
  );
  const [model, setModel] = useState<TeamRequest["model"] | null>(null);
  const [checked, setChecked] = useState<{ request: TeamRequest; preview: TeamPreview } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const preview = useAtomCommand(serverEnvironment.botsTeamPreview, { reportFailure: false });
  const submit = useAtomCommand(serverEnvironment.botsTeamAction, { reportFailure: false });

  function back() {
    setError(null);
    if (checked) setChecked(null);
    else setProposal(null);
  }

  async function next(candidate = proposal) {
    if (!candidate || pending || !model) return;
    setPending(true);
    setError(null);
    if (checked) {
      const result = await submit({
        environmentId,
        input: {
          action: "start",
          request: checked.request,
          fingerprint: checked.preview.plan.fingerprint,
        },
      });
      setPending(false);
      if (result._tag === "Success") return close();
      setChecked(null);
      setError(gt("This request changed or is no longer available. Review the current result."));
      return;
    }
    const request = {
      ...candidate,
      model,
      briefs: candidate.briefs.map((brief) => {
        const file = paths[brief.member.id]?.trim();
        return file ? { ...brief, file } : brief;
      }),
    };
    const result = await preview({ environmentId, input: request });
    setPending(false);
    if (result._tag === "Success") return setChecked({ request, preview: result.value });
    const cause = squashAtomCommandFailure(result);
    const code = typeof cause === "object" && cause && "code" in cause ? cause.code : null;
    setError(
      code === "invalid"
        ? gt("Enter a tracked source file for each coding agent.")
        : code === "unsupported"
          ? gt("Choose an available model that can work without tools.")
          : gt("This request changed or is no longer available. Review the current result."),
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup variant="messenger">
        <DialogTitle>
          {proposal || checked
            ? gt("Review request")
            : research
              ? gt("Research")
              : gt("Ask {name}’s team", { name: lead.name })}
        </DialogTitle>
        <div className="messenger-dialog-body">
          <div hidden={!!proposal || !!checked}>
            {research ? (
              <ResearchEditor
                lead={lead}
                initial={revisit}
                ready={!!model}
                close={close}
                pending={pending}
                error={error}
                preview={(request) => void next(request)}
              >
                <TeamModelPicker
                  environmentId={environmentId}
                  projectId={null}
                  model={model}
                  choose={setModel}
                />
              </ResearchEditor>
            ) : (
              <TeamBriefEditor
                lead={lead.name}
                {...(revisit && { initial: revisit.briefs })}
                members={members}
                close={close}
                projectPicker={home && <AgentProject target={target} />}
                projectName={home ? target.selected?.title : projectName}
                review={(briefs, needsProject) => {
                  const selected = home
                    ? needsProject
                      ? (target.selected?.id ?? null)
                      : null
                    : projectId;
                  setProposal({
                    id: randomUUID(),
                    lead: { id: lead.id, revision: lead.revision },
                    threadId: home ? null : threadId,
                    draft: !home && draft,
                    projectId: selected,
                    briefs,
                  });
                  setModel(null);
                }}
              />
            )}
          </div>
          {(proposal || checked) && (
            <>
              {checked ? (
                <TeamReview {...checked} />
              ) : (
                proposal && (
                  <fieldset className="flex flex-col gap-3" disabled={pending}>
                    <TeamModelPicker
                      environmentId={environmentId}
                      projectId={proposal.projectId}
                      model={model}
                      choose={setModel}
                    />
                    {proposal.briefs.map(({ member: { id } }) => {
                      const member = members.find((m) => m.id === id);
                      return (
                        member?.kind === "coding" && (
                          <label className="messenger-field" key={id}>
                            {member.name} · {gt("File path")}
                            <input
                              placeholder={gt("Suggest from brief")}
                              maxLength={384}
                              value={paths[id] ?? ""}
                              onChange={(event) => setPaths({ ...paths, [id]: event.target.value })}
                            />
                          </label>
                        )
                      );
                    })}
                    <p className="messenger-note">
                      {gt(
                        "Preview what will be shared. The model won’t receive anything until you approve.",
                      )}
                    </p>
                  </fieldset>
                )
              )}
              {error && (
                <p className="messenger-note mt-2" role="alert">
                  {error}
                </p>
              )}
              <div className="messenger-actions">
                <button type="button" disabled={pending} onClick={back}>
                  {gt("Back")}
                </button>
                <button
                  type="button"
                  className="messenger-solid"
                  disabled={pending || !model}
                  onClick={() => void next(checked?.request)}
                  aria-busy={pending}
                >
                  {checked ? gt("Share & start") : gt("Preview")}
                </button>
              </div>
            </>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
