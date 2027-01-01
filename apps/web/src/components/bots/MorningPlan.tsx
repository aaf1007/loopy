import { useAtomValue } from "@effect/atom-react";
import {
  nextReportTime,
  formatWatchTime,
  matchesMorningItem,
  ownsHomeWork,
} from "@t3tools/client-runtime/bot-jobs";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  BotSummary,
  BriefAccess,
  BriefAppsResult,
  BriefSource,
  FixOrigin,
  FixResult,
  MorningDecision,
  MorningReport,
  MorningReview,
  ProjectId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { sameMorningOwner } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { SunriseIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useProjects } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { leadDirectoryAtom } from "~/state/threadLeads";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { RevokePlan } from "./RevokePlan";
import { Input } from "../ui/input";
import { Checkbox } from "../ui/checkbox";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { requestFix } from "./usePrivateFix";
import { BriefReply, useReplyEdits } from "./BriefReply";

type Props = {
  canPropose: boolean;
  thread: ScopedThreadRef;
  home: BotSummary | null;
  projectId: ProjectId | null;
  results: readonly FixResult[];
  onShowCheckout: (jobId: string) => void;
};
type Actions = { send: (decision: MorningDecision) => Promise<void>; pending: boolean };

function SourcePicker({
  sources,
  onChange,
  selected,
  label,
  optional,
}: {
  sources: readonly BriefSource[];
  selected: string;
  label: string;
  optional?: boolean;
  onChange: (key: string) => void;
}) {
  const gt = useGT();
  const value = sources.find((item) => item.key === selected);
  return (
    <Select value={selected} onValueChange={(key) => onChange(key ?? "")}>
      <SelectTrigger size="sm" className="w-full min-w-0" aria-label={label}>
        <SelectValue>
          {value ? value.label + " · " + value.account : optional ? gt("No calendar") : label}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {optional && <SelectItem value="">{gt("No calendar")}</SelectItem>}
        {sources.map((item) => (
          <SelectItem key={item.key} value={item.key}>
            {item.label} · {item.account}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
function ScopePicker({
  thread,
  projectId,
  owner,
  access,
  send,
  pending,
}: Pick<Props, "thread" | "projectId"> & Actions & { owner: FixOrigin; access: BriefAccess }) {
  const gt = useGT();
  const { environmentId } = thread;
  const env = useEnvironment(environmentId);
  const projects = useProjects().filter(
    (item) =>
      item.environmentId === environmentId &&
      !item.archivedAt &&
      !isScratchProject(item, env?.serverConfig?.scratchWorkspaceRoot),
  );
  const mail = access.sources.filter((input) => input.sample && input.kind === "mail");
  const events = access.sources.filter((input) => input.sample && input.kind === "calendar");
  const [mailId, setMail] = useState("");
  const [calendarId, setCalendar] = useState("");
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [selection, setSelection] = useState(projectId);
  const project = projects.find((item) => item.id === selection);
  const source = mail.find((item) => item.key === mailId);
  const calendar = events.find((item) => item.key === calendarId) ?? null;
  if (!projects.length) return <p role="status">{gt("Add a project to continue.")}</p>;
  if (!mail.length)
    return (
      <p className="text-muted-foreground">
        {gt("This host has no approved test inbox. You can still review a fix once.")}
      </p>
    );
  return (
    <div className="grid gap-2">
      <p>
        {gt(
          "Select one project and a read-only support queue for the next seven days. A calendar is optional.",
        )}
      </p>
      <Select
        value={selection ?? ""}
        disabled={!!projectId}
        onValueChange={(key) => setSelection(projects.find((item) => item.id === key)?.id ?? null)}
      >
        <SelectTrigger size="sm" aria-label={gt("Review project")} className="w-full min-w-0">
          <SelectValue>{project?.title ?? gt("Choose a project")}</SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {projects.map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.title}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <SourcePicker
        label={gt("Support queue")}
        sources={mail}
        selected={mailId}
        onChange={setMail}
      />
      {events.length > 0 && (
        <SourcePicker
          label={gt("Calendar")}
          sources={events}
          selected={calendarId}
          onChange={setCalendar}
          optional
        />
      )}
      <label className="flex items-center gap-2 text-xs">
        {gt("Time zone")}
        <Input
          className="min-w-0 flex-1"
          size="sm"
          value={zone}
          maxLength={80}
          aria-label={gt("Time zone")}
          onChange={(event) => setZone(event.target.value)}
        />
      </label>
      <div className="flex justify-end">
        <Button
          size="pill"
          variant="inverse"
          disabled={pending || !source || !project || !zone.trim()}
          onClick={() => {
            if (source && project)
              void send({
                action: "review",
                owner,
                projectId: project.id,
                timeZone: zone.trim(),
                source: { key: source.key, revision: source.revision },
                calendar: calendar ? { key: calendar.key, revision: calendar.revision } : null,
              });
          }}
        >
          {gt("Review plan")}
        </Button>
      </div>
    </div>
  );
}

function PlanActions({
  plan,
  pending,
  send,
  canPropose,
}: Actions & Pick<Props, "canPropose"> & { plan: MorningReview }) {
  const gt = useGT();
  const reviewing = plan.state === "review";
  const [selected, setSelected] = useState(false);
  const setup = !reviewing || selected ? plan.checkoutSetup : undefined;
  const request = (action: "confirm" | "pause" | "resume" | "end" | "revoke" | "read") =>
    void send({
      action,
      id: plan.id,
      revision: plan.revision,
      ...(setup && (action === "confirm" || action === "resume") ? { checkoutSetup: setup } : {}),
    });
  const lock = pending || (!!setup && !canPropose);
  return (
    <div className="grid min-w-0 gap-2">
      {reviewing && plan.checkoutSetup && (
        <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-muted/60 px-3 py-2 text-sm font-medium">
          <Checkbox
            checked={selected}
            onCheckedChange={setSelected}
            disabled={pending || !canPropose}
          />
          {gt("Prepare one private fix each morning")}
        </label>
      )}
      {setup && plan.state !== "active" && (
        <div className="grid gap-1 px-1 text-xs leading-5">
          <p>
            {gt(
              "At 7:30 AM, try the matching sample report with the nearest deadline. One attempt in a private worktree, up to 2 minutes. Stop by 7:50 AM.",
            )}
          </p>
          <p>
            {gt(
              "Edit only the free shipping condition in checkout.html. Test $49.99, $50 and $50.01 in Chromium.",
            )}
          </p>
          <p>
            {gt(
              "Checks run offline without a model, project scripts or paid fallback. Keep the host awake for the 8 AM brief.",
            )}
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-1">
        {reviewing ? (
          <Button
            size="pill"
            variant="ghost-muted"
            disabled={pending}
            onClick={() => request("end")}
          >
            {gt("Cancel")}
          </Button>
        ) : (
          <RevokePlan pending={pending} onConfirm={() => request("revoke")} />
        )}
        {reviewing && (
          <Button size="pill" variant="inverse" disabled={lock} onClick={() => request("confirm")}>
            {setup ? gt("Enable morning preparation") : gt("Save read-only plan")}
          </Button>
        )}
        {plan.state === "paused" && (
          <Button size="pill" variant="inverse" disabled={lock} onClick={() => request("resume")}>
            {gt("Resume plan")}
          </Button>
        )}
        {plan.state === "active" && (
          <>
            <Button
              size="pill"
              variant="outline"
              disabled={pending}
              onClick={() => request("pause")}
            >
              {gt("Pause plan")}
            </Button>
            <Button
              size="pill"
              variant="inverse"
              disabled={pending}
              onClick={() => request("read")}
            >
              {gt("Read morning brief")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function Report({
  thread,
  home,
  plan,
  report,
  access,
  send,
  pending,
  results,
  onShowCheckout,
}: Pick<Props, "thread" | "home" | "results" | "onShowCheckout"> &
  Actions & { plan: MorningReview; report: MorningReport; access: BriefAccess }) {
  const gt = useGT();
  const { forEntry: editProps } = useReplyEdits();
  const [local, setLocal] = useState<{
    observedAt: string;
    drafts: BriefAppsResult["drafts"];
  } | null>(null);
  const drafts =
    local?.observedAt === report.observedAt ? local.drafts : (report.brief?.drafts ?? []);
  const [all, setAll] = useState(false);
  if (report.sourceVersion !== access.version)
    return <p role="alert">{gt("Sources changed. Refresh before using this brief.")}</p>;
  const time = (value: string) => formatWatchTime(plan, value, "time");
  const brief = report.brief;
  return (
    <div className="grid min-w-0 gap-2 rounded-xl bg-muted/50 p-2">
      <h3 className="text-xs font-medium">
        {gt("As of {time}", { time: time(report.observedAt) })}
      </h3>
      {plan.checkoutSetup && report.preparation && (
        <p role="status">
          {report.preparation === "missed"
            ? gt("The preparation window closed. Review reports manually.")
            : gt("Preparation was interrupted. No automatic retry.")}
        </p>
      )}
      {report.limited && (
        <p role="alert">{gt("Some records are missing. No fix can start from this brief.")}</p>
      )}
      {report.meetings.map((meeting) => (
        <p key={meeting.entry}>
          {time(meeting.at)} · {meeting.title}
        </p>
      ))}
      {report.items.length === 0 && <p>{gt("No recent reports in this queue.")}</p>}
      {report.items.slice(0, all ? undefined : 3).map((item) => {
        const entry = brief?.entries.find(
          (value) => value.id === item.entry && value.source === plan.source.key,
        );
        const decision = brief?.decisions.find(
          (value) => value.entry === item.entry && value.source === plan.source.key,
        );
        const job = results.find(({ job }) => matchesMorningItem(plan, item, job))?.job;
        const saved = drafts.find((value) => value.entry === item.entry);
        return (
          <div key={item.entry} className="grid min-w-0 gap-1">
            {home && brief && entry && decision ? (
              <BriefReply
                bot={home}
                environmentId={thread.environmentId}
                entry={entry}
                decision={decision}
                result={brief}
                {...editProps(entry)}
                job={job}
                saved={saved}
                access={access}
                zone={plan.timeZone}
                onChange={(draft) =>
                  setLocal((old) => ({
                    observedAt: report.observedAt,
                    drafts: [
                      ...(draft ? [draft] : []),
                      ...(old?.observedAt === report.observedAt ? old.drafts : drafts).filter(
                        (value) => value.entry !== item.entry,
                      ),
                    ],
                  }))
                }
              />
            ) : (
              <strong>{item.title}</strong>
            )}
            <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-muted-foreground">
              {item.due && <span>{gt("Due {time}", { time: time(item.due) })}</span>}
              {!item.eligible ? (
                <span>{gt("Review manually")}</span>
              ) : job ? (
                <Button size="xs" variant="outline" onClick={() => onShowCheckout(job.jobId)}>
                  {gt("Show checkout result")}
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    void send({
                      action: "propose",
                      id: plan.id,
                      revision: plan.revision,
                      entry: item.entry,
                      entryRevision: item.entryRevision,
                    })
                  }
                >
                  {gt("Review private fix")}
                </Button>
              )}
            </div>
          </div>
        );
      })}
      {report.items.length > 3 && (
        <Button size="xs" variant="ghost" onClick={() => setAll(!all)}>
          {all ? gt("Show less") : gt("Show all reports")}
        </Button>
      )}
    </div>
  );
}

export function MorningPlan({
  thread,
  home,
  projectId,
  results,
  onShowCheckout,
  canPropose,
}: Props) {
  const gt = useGT();
  const { environmentId } = thread;
  const host = useEnvironment(environmentId);
  const lead = useAtomValue(leadDirectoryAtom(environmentId), (snapshot) =>
    snapshot?.leads.find((item) => item.threadId === thread.threadId),
  );
  const owner: FixOrigin | null = home
    ? { kind: "home", id: home.id, revision: home.revision }
    : lead && !lead.completed
      ? { kind: "thread", threadId: thread.threadId, leadRevision: lead.revision }
      : null;
  const data = useEnvironmentQuery(
    owner
      ? serverEnvironment.morningReview({
          environmentId,
          input:
            owner.kind === "home"
              ? { kind: "home", id: owner.id }
              : { kind: "thread", threadId: thread.threadId },
        })
      : null,
  );
  const sources = useEnvironmentQuery(
    owner ? serverEnvironment.botsBriefAccess({ environmentId, input: {} }) : null,
  );
  const command = useAtomCommand(serverEnvironment.morningDecision, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const send = async (input: MorningDecision) => {
    if (pending) return;
    setPending(true);
    setError(false);
    const reply = await command({ environmentId, input });
    setPending(false);
    setError(reply._tag === "Failure");
    if (reply._tag === "Success" && input.action === "propose") requestFix(null);
  };
  const plan = data.isSuccess ? data.data?.plan : null;
  const unavailable = sources.error || sources.data?.unavailable;
  const restricted =
    data.data?.restricted ??
    (unavailable && (plan?.state === "active" || plan?.state === "paused") ? plan : null);
  const current = restricted ?? plan;
  const next = !restricted && nextReportTime(plan);
  const matches =
    !!owner &&
    (!current ||
      (home ? ownsHomeWork(home, current.owner) : sameMorningOwner(current.owner, owner)));
  const report = data.data?.report;
  const access = sources.data;
  const status = () => {
    if (!matches || data.error) return gt("Check the owner and source permissions.");
    if (!data.isSuccess) return gt("Checking…");
    if (current?.state === "paused") return gt("Plan paused");
    if (restricted) return null;
    if (plan?.state !== "active") return gt("Test data · Nothing scheduled");
    return plan.checkoutSetup
      ? gt("Test data · Prepare at 7:30 AM · Brief at 8 AM")
      : gt("On demand · Test data · Each fix needs approval.");
  };
  const description = status();
  return (
    <div className="grid min-w-0 gap-2" role="region" aria-label={gt("Morning plan")}>
      <div className="flex items-center gap-2">
        <SunriseIcon className="size-4" />
        <h2 className="flex-1 font-medium">
          {gt("Morning plan")} · {home?.name ?? gt("Lead", { $context: "project thread role" })}
        </h2>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt("Close plan")}
          onClick={() => requestFix(null)}
        >
          <XIcon />
        </Button>
      </div>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
      {!owner || !matches || !data.isSuccess || data.error ? null : restricted ? (
        <>
          <p role="alert">
            {gt("Plan details are hidden. To set up a new plan, revoke this one first.")}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <RevokePlan
              key={restricted.id + ":" + restricted.revision}
              pending={pending}
              onConfirm={() =>
                void send({ action: "revoke", id: restricted.id, revision: restricted.revision })
              }
            />
            {restricted.state === "active" && (
              <Button
                size="pill"
                variant="inverse"
                disabled={pending}
                onClick={() =>
                  void send({ action: "pause", id: restricted.id, revision: restricted.revision })
                }
              >
                {gt("Pause plan")}
              </Button>
            )}
          </div>
        </>
      ) : unavailable ? (
        <p role="alert">{gt("Check the owner and source permissions.")}</p>
      ) : !sources.isSuccess || !access ? (
        <p>{gt("Checking…")}</p>
      ) : !plan ? (
        <ScopePicker
          thread={thread}
          owner={owner}
          projectId={projectId}
          pending={pending}
          send={send}
          access={access}
        />
      ) : (
        <>
          <details
            key={plan.state}
            open={plan.state !== "active"}
            className="min-w-0 wrap-anywhere text-xs leading-4.5 text-foreground/80"
          >
            <summary className="cursor-pointer text-sm font-medium text-foreground">
              {plan.projectTitle} · {plan.source.label} · {plan.timeZone}
            </summary>
            <div className="mt-1.5 grid min-w-0 gap-1 ps-3">
              <details>
                <summary className="min-h-6 cursor-pointer leading-6 text-foreground pointer-coarse:min-h-11 pointer-coarse:leading-11">
                  {host?.label ?? environmentId} ·{" "}
                  {gt("main @ {commit}", { commit: plan.baseSha.slice(0, 8) })}
                </summary>
                <p className="my-1 font-mono">
                  {plan.workspaceRoot} · {plan.baseSha}
                </p>
              </details>
              <p>
                {plan.source.label} · {plan.source.account}
              </p>
              {plan.calendar && (
                <p>
                  {plan.calendar.label} · {plan.calendar.account}
                </p>
              )}
              <p>
                {gt(
                  "Read the last 24 hours of mail and today’s selected events. No model access to messages.",
                )}
              </p>
              {plan.state === "review" && (
                <p>{gt("This plan lasts seven days. By default, each fix needs approval.")}</p>
              )}
              {plan.state === "active" && plan.checkoutSetup && (
                <p>
                  {gt(
                    "One private checkout.html change per morning. Offline checks only, up to 2 minutes. No model or paid fallback.",
                  )}
                </p>
              )}
              {plan.state !== "review" && (
                <p>
                  {gt("Ends {date}", {
                    date: formatWatchTime(plan, plan.expiresAt),
                  })}
                </p>
              )}
            </div>
          </details>
          {next && (
            <p className="text-xs text-foreground/80">
              {gt("Next report")} · {next}
            </p>
          )}
          <PlanActions
            key={plan.id + ":" + plan.revision}
            canPropose={canPropose}
            plan={plan}
            pending={pending}
            send={send}
          />
          {plan.state === "active" && report && (
            <Report
              key={plan.id}
              {...{ plan, access, report, home, thread, send, results, onShowCheckout }}
              pending={pending || !canPropose}
            />
          )}
        </>
      )}
      {error && (
        <p role="alert">
          {gt(
            "Check the approved source, time zone, project and starting commit. Review the plan again.",
          )}
        </p>
      )}
    </div>
  );
}
