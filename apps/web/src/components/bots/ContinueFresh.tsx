import { useAtomValue } from "@effect/atom-react";
import type { BotSessionRequest, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { GitBranchIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";

type Target = {
  input: BotSessionRequest;
  name: string;
  project: string;
};

type Draft = Target & ScopedThreadRef & { initial: string };

export function useContinueFresh(active: ScopedThreadRef) {
  const gt = useGT();
  const canEdit = useAtomValue(serverEnvironment.botsSession.permissionAtom(active.environmentId));
  const session = useAtomCommand(serverEnvironment.botsSession);
  const [draft, setDraft] = useState<Draft | null>(null);
  const current = useStableCallback(
    (target: ScopedThreadRef) =>
      active.threadId === target.threadId && active.environmentId === target.environmentId,
  );

  async function preview(target: Target) {
    if (!canEdit) return;
    const result = await session({ environmentId: active.environmentId, input: target.input });
    if (result._tag !== "Success" || !current(active)) return;
    if (result.value.recorded) {
      toastManager.add({
        type: "info",
        title: gt("{name} already has a fresh session.", { name: target.name }),
      });
      return;
    }
    const { goal, request } = result.value.brief;
    const initial = [goal, request]
      .filter(Boolean)
      .join("\n")
      .slice(0, 920)
      .replace(/[\uD800-\uDBFF]$/, "");
    setDraft({ ...target, ...active, initial });
  }

  return {
    canEdit,
    preview,
    dialog:
      canEdit &&
      draft &&
      draft.threadId === active.threadId &&
      draft.environmentId === active.environmentId ? (
        <FreshEditor draft={draft} close={() => setDraft(null)} />
      ) : null,
  };
}

function FreshEditor({ draft, close }: { draft: Draft; close: () => void }) {
  const gt = useGT();
  const { name, project, environmentId, input } = draft;
  const session = useAtomCommand(serverEnvironment.botsSession, { reportFailure: false });
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(draft.initial);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const approved = text.trim();
  const valid = approved.length > 0 && approved.length <= 920;

  async function save() {
    if (!valid || pending) return;
    setPending(true);
    setFailed(false);
    const result = await session({ environmentId, input: { ...input, text: approved } });
    if (result._tag === "Success") return close();
    setPending(false);
    setFailed(true);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup variant="messenger" initialFocus={ref}>
        <DialogTitle>{gt("Continue fresh")}</DialogTitle>
        <form
          className="messenger-dialog-body flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset className="messenger-creation min-w-0" disabled={pending}>
            <p className="messenger-note">
              {gt(
                "{name} continues automatically when context runs low. You can start fresh now with the handoff below. Your chat, working copy and running tasks stay in place.",
                { name },
              )}
            </p>
            <label className="messenger-field">
              {gt("Handoff to {name}", { name })}
              <textarea
                ref={ref}
                rows={6}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setFailed(false);
                }}
                aria-invalid={approved.length > 920}
              />
            </label>
            {approved.length > 920 && (
              <p className="messenger-note" role="alert">
                {approved.length} / 920
              </p>
            )}
            <div className="messenger-note flex items-center gap-2">
              <GitBranchIcon size={14} className="shrink-0" />
              <span className="truncate" dir="auto">
                {[project, input.branch].filter(Boolean).join(" · ")}
              </span>
            </div>
            {failed && (
              <p className="messenger-note" role="alert">
                {gt("Couldn’t start a fresh session. Check the chat and try again.")}
              </p>
            )}
          </fieldset>
          <div className="messenger-actions">
            <button type="button" disabled={pending} onClick={close}>
              {gt("Cancel")}
            </button>
            <button type="submit" className="messenger-solid" disabled={pending || !valid}>
              {gt("Start fresh session")}
            </button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
