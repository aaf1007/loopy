import { useAtomValue } from "@effect/atom-react";
import {
  type BotSummary,
  type FixOrigin,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { ImageIcon, XIcon } from "lucide-react";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useEnvironment } from "~/state/environments";
import { leadDirectoryAtom } from "~/state/threadLeads";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Checkbox } from "../ui/checkbox";
import { Select, SelectTrigger, SelectPopup, SelectItem, SelectValue } from "../ui/select";
import { requestFix, useFixAction } from "./usePrivateFix";
import { type RepairDefaults, RepairOptions } from "./RepairOptions";
import { TargetProject, useTargetProject } from "./ProjectFields";
import { useBots } from "./useBots";

function useReport(target: DraftId | ScopedThreadRef | null) {
  const [draft] = useState(
    () => target && useComposerDraftStore.getState().getComposerDraft(target),
  );
  const [text, setText] = useState(draft?.prompt ?? "");
  const [image, setImage] = useState<string | null>(draft?.images[0]?.previewUrl ?? null);
  const [file, setFile] = useState<File | null>(draft?.images[0]?.file ?? null);
  const [issue, setIssue] = useState(false);
  const [loading, setLoading] = useState(false);
  const attach = (file?: File) => {
    if (!file) return;
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > 5_000_000 ||
      file.size === 0
    ) {
      setIssue(true);
      return;
    }
    setLoading(true);
    const reader = new FileReader();
    reader.onloadend = () => {
      setLoading(false);
      if (typeof reader.result === "string") {
        setFile(file);
        setImage(reader.result);
        setIssue(false);
      } else setIssue(true);
    };
    reader.readAsDataURL(file);
  };
  return { text, setText, image, setImage, issue, loading, attach, file: image ? file : null };
}

export function FixRequest({
  canPropose,
  thread,
  draftId,
  home,
  projectId,
  selection,
  repair,
}: {
  repair?: RepairDefaults;
  canPropose: boolean;
  thread: ScopedThreadRef;
  draftId: DraftId | null;
  home: BotSummary | null;
  projectId: ProjectId | null;
  selection: string | undefined;
}) {
  const gt = useGT();
  const { environmentId } = thread;
  const { data } = useBots(environmentId);
  const target = useTargetProject(environmentId, projectId);
  const { selected, projects } = target;
  const isolated =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botProjectChats;
  const eligible =
    data?.bots.filter(
      (bot) =>
        bot.enabled &&
        bot.kind !== "bot" &&
        (isolated || (!bot.needsReview && bot.toolCount === 0)) &&
        bot.id !== home?.id &&
        (repair ||
          !bot.modelSelection ||
          (bot.modelSelection.instanceId === "devReplay" &&
            bot.modelSelection.model === "checkout")),
    ) ?? [];
  const [workerId, setWorkerId] = useState(selection && selection !== home?.id ? selection : "");
  const worker = eligible.find((bot) => bot.id === workerId);
  const lead = useAtomValue(leadDirectoryAtom(environmentId), (snapshot) =>
    snapshot?.leads.find((item) => item.threadId === thread.threadId),
  );
  const origin: FixOrigin = home
    ? { kind: "home", id: home.id, revision: home.revision }
    : draftId
      ? { kind: "draft", draftId }
      : { kind: "thread", threadId: thread.threadId, leadRevision: lead?.revision ?? null };
  const [guest, setGuest] = useState(false);
  const [inspect, setInspect] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = useFixAction(environmentId);
  // A handoff from a daily report must never copy an unrelated chat draft or screenshot.
  const report = useReport(repair?.check ? null : (draftId ?? thread));
  const ready = !!(
    canPropose &&
    (repair
      ? report.text.trim() && (!report.image || report.file)
      : report.image || report.text.trim()) &&
    !report.loading &&
    !report.issue &&
    selected &&
    (!workerId || worker) &&
    !lead?.completed &&
    (repair ? origin.kind === "home" || (origin.kind === "thread" && !!lead) : guest)
  );
  const propose = async () => {
    if (repair || !ready || saving || !selected) return;
    setSaving(true);
    const problem = await submit({
      action: "propose",
      projectId: selected.id,
      origin,
      worker: worker ? { id: worker.id, revision: worker.revision } : null,
      source: report.image ? "screenshot" : "text",
      guest: true,
      access: inspect ? "inspect" : "repair",
    });
    setSaving(false);
    setError(problem);
    if (!problem) requestFix(null);
  };
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">{repair ? gt("Fix a project") : gt("Checkout demo")}</h2>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt("Close")}
          onClick={() => requestFix(null)}
        >
          <XIcon />
        </Button>
      </div>
      <div className="flex gap-3">
        {report.image && (
          <div className="relative shrink-0">
            <img
              alt={repair ? gt("Screenshot") : gt("Checkout screenshot")}
              className="size-24 rounded-lg border object-contain"
              src={report.image}
              onError={() => report.setImage(null)}
            />
            <div className="absolute end-0 top-0">
              <Button
                size="icon-xs"
                variant="secondary"
                aria-label={gt("Remove screenshot")}
                onClick={() => report.setImage(null)}
              >
                <XIcon />
              </Button>
            </div>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <Textarea
            aria-label={gt("Bug report")}
            value={report.text}
            rows={2}
            maxLength={4000}
            placeholder={
              repair
                ? gt("What went wrong? Describe what should change.")
                : gt("What went wrong? Describe it or attach a screenshot.")
            }
            onChange={(event) => report.setText(event.target.value)}
          />
        </div>
      </div>
      {!report.image && (
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <ImageIcon className="size-4" />
          {gt("Screenshot")}
          <Input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="min-w-0 flex-1"
            disabled={report.loading}
            onChange={(event) => report.attach(event.target.files?.[0])}
          />
        </label>
      )}
      {report.issue && <p role="alert">{gt("Choose a PNG, JPEG or WebP smaller than 5 MB.")}</p>}
      <div className="grid min-w-0 gap-2 @sm:grid-cols-2">
        <TargetProject {...target} />
        <Select value={workerId} onValueChange={(id) => setWorkerId(id ?? "")}>
          <SelectTrigger size="sm" className="min-w-0 w-full" aria-label={gt("Coding agent")}>
            <SelectValue>
              {worker?.name ?? (workerId ? gt("Bot unavailable") : gt("No bot"))}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <SelectItem value="">{gt("No bot")}</SelectItem>
            {eligible.map((bot) => (
              <SelectItem key={bot.id} value={bot.id}>
                {bot.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {worker && isolated && worker.toolCount > 0 && (
        <p className="text-xs text-muted-foreground">
          {gt("Connected apps are off for this task.")}
        </p>
      )}
      {lead?.completed && <p role="status">{gt("Reopen this goal to propose work.")}</p>}
      {repair ? (
        <RepairOptions
          environmentId={environmentId}
          projectId={selected?.id ?? null}
          origin={origin}
          worker={worker}
          task={report.text.trim()}
          image={report.file}
          ready={ready}
          defaults={repair}
        />
      ) : (
        <>
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              {gt(
                "For this local pilot, confirm the symptom yourself. Only the guest checkout steps go to the worker.",
              )}
            </p>
            {!projects.length && <p>{gt("Add the checkout fixture as a project to continue.")}</p>}
          </div>
          <label className="flex items-start gap-2">
            <Checkbox checked={guest} onCheckedChange={(value) => setGuest(value === true)} />
            {gt("Did a guest see a $55 total for a $50 order?")}
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={inspect} onCheckedChange={(value) => setInspect(value === true)} />
            {gt("Check only, without editing the file")}
          </label>
          {error && (
            <p role="alert" className="text-destructive-foreground">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => requestFix(null)}>
              {gt("Cancel")}
            </Button>
            <Button size="sm" disabled={!ready || saving} onClick={() => void propose()}>
              {gt("Review request")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
