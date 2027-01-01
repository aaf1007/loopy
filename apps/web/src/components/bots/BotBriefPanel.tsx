import {
  briefSourcesFor,
  googleCheckFor,
  sameWeekdaySource,
  weekdayChoices,
} from "@t3tools/client-runtime/bot-jobs";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  acceptsWorkRevision,
  type WeekdayPlan,
  type BriefAccess,
  type BriefAppsResult,
  type BotBriefResult,
  type BotSummary,
  type EnvironmentId,
  type FixResult,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { RefreshCwIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useProjects } from "~/state/entities";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { HiddenReplyNotice, useReplyEdits } from "./BriefReply";
import { BriefResults } from "./BriefResults";
import { useBriefAccess } from "./useBriefAccess";
import { GoogleSources } from "./GoogleSources";
import { Input } from "../ui/input";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Textarea } from "../ui/textarea";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { WeekdayChoices } from "./WeekdayChoices";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { BotAvatar } from "./BotAvatar";
import { requestMorning, useCanFix } from "./usePrivateFix";
import { closeBrief, guardBrief, openBrief } from "./botPanel";

type Selection = WeekdayPlan["sources"][number] | { key: string };

type Props = {
  weekday?: WeekdayPlan | undefined;
  environmentId: EnvironmentId;
  bot: BotSummary;
  results: readonly FixResult[];
  threadId: ThreadId;
  onOpenThread: (id: ThreadId) => void;
};

export function BotBriefPanel(props: Props) {
  const gt = useGT();
  const { environmentId, bot, weekday } = props;
  const eligiblePlan =
    weekday?.id === bot.id &&
    weekday.state === "active" &&
    acceptsWorkRevision(bot, weekday.revision);
  const { host, connected, supported, canRead, canUseApps, access, scoped, google, sourceError } =
    useBriefAccess(environmentId, "brief");
  const edits = useReplyEdits();
  const discard = gt("Discard unsaved replies? Kept replies stay on this host.");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- register a discard prompt for panel changes triggered outside the mounted brief
  useEffect(() => {
    if (edits.dirty) return guardBrief(discard);
  }, [edits.dirty, discard]);
  useBlocker({
    disabled: !edits.dirty,
    enableBeforeUnload: edits.dirty,
    shouldBlockFn: async ({ current, next }) =>
      current.pathname !== next.pathname && !(await closeBrief()),
  });
  if (!host || !connected || !supported || !canRead)
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        {!connected
          ? gt("Reconnect to see your brief.")
          : !supported
            ? gt("Update this host to use briefs.")
            : gt("You don’t have access to this brief.")}
        {edits.dirty && <HiddenReplyNotice />}
        <Button variant="ghost-muted" size="xs" onClick={() => openBrief(null)}>
          {gt("Close")}
        </Button>
      </div>
    );
  return (
    <Brief
      {...props}
      weekday={eligiblePlan ? weekday : undefined}
      loadingApps={canUseApps && !sourceError && !access}
      pinGrants={!!host.serverConfig?.environment.capabilities.botWeekdayBrief}
      edits={edits}
      // Connecting Google must not clear the projects already chosen.
      key={JSON.stringify([
        eligiblePlan ? weekday.version : access?.sources.filter((source) => source.sample),
        canUseApps,
      ])}
      access={access}
      scoped={scoped}
      google={google}
      sourceError={sourceError}
      host={host.label}
      scratchRoot={host.serverConfig?.scratchWorkspaceRoot}
    />
  );
}

function Brief({
  weekday,
  pinGrants,
  loadingApps,
  threadId,
  environmentId,
  bot,
  results,
  onOpenThread,
  host,
  scratchRoot,
  edits,
  access,
  google,
  scoped,
  sourceError,
}: Props & {
  pinGrants: boolean;
  loadingApps: boolean;
  edits: ReturnType<typeof useReplyEdits>;
  access: BriefAccess | null;
  google: boolean;
  scoped: boolean;
  sourceError: boolean;
  host: string;
  scratchRoot: string | null | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const canPlan = useCanFix(environmentId);
  const projects = useProjects().filter(
    (p) => p.environmentId === environmentId && !p.archivedAt && !isScratchProject(p, scratchRoot),
  );
  const [ids, setIds] = useState<readonly ProjectId[]>(weekday?.projectIds ?? []);
  const [result, setResult] = useState<BotBriefResult | null>(null);
  const [apps, setApps] = useState<BriefAppsResult | null>(null);
  const [selection, setSelection] = useState<readonly Selection[]>(weekday?.sources ?? []);
  const [googleKeys, setGoogleKeys] = useState<readonly string[]>([]);
  const [googleBusy, setGoogleBusy] = useState(false);
  const pendingGoogle = googleKeys.length > 0;
  const permitted = briefSourcesFor(access, { botId: bot.id, scoped });
  const grants = pinGrants ? weekdayChoices(access, bot.id) : [];
  const selectSource = ({ key }: { key: string }): Selection =>
    grants.find(({ ref }) => ref.key === key)?.ref ?? { key };
  const sources = permitted.filter((source) =>
    selection.some(
      (s) =>
        s.key === source.key &&
        (!("kind" in s) || grants.some(({ ref }) => sameWeekdaySource(s, ref))),
    ),
  );
  const [selectedTextId, setSelectedTextId] = useState<string>();
  const [manual, setManual] = useState(false);
  const [text, setText] = useState("");
  const [timeZone, setTimeZone] = useState(
    () => weekday?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const readApps = useAtomCommand(serverEnvironment.botsBriefApps, { reportFailure: false });
  const requestApps = manual || sources.length > 0;
  const hasSelection = !!ids.length || requestApps;
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sample, setSample] = useState(false);
  const read = useAtomCommand(serverEnvironment.botsBrief, { reportFailure: false });
  const missing = ids.some((id) => !projects.some((p) => p.id === id));
  const missingSource = sources.length !== selection.length;
  const lostGrant = missingSource && selection.some((choice) => "kind" in choice);
  const showClearSelection = hasSelection || pendingGoogle || missingSource;
  const canRun =
    hasSelection &&
    !missing &&
    !missingSource &&
    !reading &&
    !googleBusy &&
    !pendingGoogle &&
    (!requestApps || !!timeZone.trim());
  const select = (next: readonly ProjectId[]) => {
    setIds(next);
    setResult(null);
    setApps(null);
    setFailed(false);
    setSample(false);
  };
  function clear() {
    select([]);
    setSelection([]);
    setGoogleKeys([]);
    setManual(false);
    setText("");
    setSelectedTextId(undefined);
  }
  async function run() {
    if (!canRun) return;
    setReading(true);
    setFailed(false);
    const mail = sources.find((item) => item.kind === "mail");
    const botRef = { id: bot.id, revision: bot.revision };
    const [projectResult, appResult] = await Promise.all([
      ids.length
        ? read({
            environmentId,
            input: { ...botRef, projectIds: ids, ...(timeZone.trim() ? { timeZone } : {}) },
          })
        : null,
      requestApps
        ? readApps({
            environmentId,
            input: {
              ...botRef,
              timeZone,
              sources: sources.map(({ key, revision }) => {
                const choice = selectSource({ key });
                return {
                  key,
                  revision,
                  ...("kind" in choice && { readGrant: choice.grant ?? null }),
                };
              }),
              ...(manual && text.trim()
                ? { selectedText: text.trim(), ...(selectedTextId ? { selectedTextId } : {}) }
                : {}),
              ...(mail ? { editing: edits.entries(mail.key) } : {}),
            },
          })
        : null,
    ]);
    setResult(projectResult?._tag === "Success" ? projectResult.value : null);
    if (manual && appResult?._tag === "Success" && text.trim()) {
      setSelectedTextId(appResult.value.entries.find((item) => item.source === "manual")?.id);
    }
    setApps(appResult?._tag === "Success" ? appResult.value : null);
    setFailed(projectResult?._tag === "Failure" || appResult?._tag === "Failure");
    setReading(false);
  }
  if (weekday && ((!apps && !result) || missing || lostGrant)) {
    const close = () => openBrief(null);
    const loading = weekday.sources.length > 0 && loadingApps;
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup variant="messenger" data-chat-settings data-weekday data-brief-review>
          <DialogTitle>{gt("Morning brief")}</DialogTitle>
          <div className="messenger-dialog-body">
            <fieldset disabled={reading || loading} className="flex min-w-0 flex-col gap-3">
              <p className="messenger-note">
                <bdi>{host}</bdi> · {gt("Read only · No model calls · {zone}", { zone: timeZone })}
              </p>
              <WeekdayChoices
                options={grants.filter(({ ref }) => weekday.sources.some((s) => s.key === ref.key))}
                sources={selection.filter((s) => "kind" in s)}
                setSources={(next) => {
                  select(ids);
                  setSelection(next);
                }}
                projects={projects.filter((project) => weekday.projectIds.includes(project.id))}
                projectIds={ids}
                setProjects={select}
              />
              {loading ? (
                <p className="messenger-note" role="status">
                  {gt("Loading…")}
                </p>
              ) : (
                (missing || missingSource) && (
                  <p className="messenger-note" role="alert">
                    {gt("A selected source is unavailable. Check access or clear the selection.")}{" "}
                    <button className="cursor-pointer underline" type="button" onClick={clear}>
                      {gt("Clear selection")}
                    </button>
                  </p>
                )
              )}
              {edits.dirty && <HiddenReplyNotice />}
              {failed && (
                <p className="messenger-note" role="alert">
                  {gt("Could not read a selected source. Check access and try again.")}
                </p>
              )}
            </fieldset>
          </div>
          <div className="messenger-actions flex-wrap">
            <button type="button" onClick={close}>
              {gt("Cancel")}
            </button>
            <button
              type="button"
              className="messenger-solid"
              disabled={loading || !canRun}
              onClick={() => void run()}
            >
              {reading ? gt("Checking…") : gt("Run once")}
            </button>
          </div>
        </DialogPopup>
      </Dialog>
    );
  }
  return (
    <section
      aria-label={gt("Morning brief")}
      className={weekday ? "min-w-0" : "my-2 min-w-0"}
      data-weekday-results={weekday ? "" : undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          openBrief(null);
        }
      }}
    >
      <div
        className={
          weekday
            ? "relative max-w-[358px] text-sm text-(--chat-ink)"
            : "rounded-2xl border border-border/60 bg-muted/60 px-4 py-3 text-sm"
        }
      >
        <div className={weekday ? "absolute end-0 top-0" : "flex items-center gap-2"}>
          {!weekday && (
            <>
              <BotAvatar avatar={bot} size={26} />
              <h2 className="font-medium">{gt("Morning brief")}</h2>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{host}</span>
            </>
          )}
          {!weekday && canPlan && (
            <Button
              size="pill"
              variant="outline"
              onClick={() => requestMorning({ environmentId, threadId })}
            >
              {gt("Morning plan")}
            </Button>
          )}
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt("Close brief")}
            onClick={() => openBrief(null)}
          >
            <XIcon />
          </Button>
        </div>
        {missing && (
          <p role="alert" className="my-2 text-warning-foreground">
            {gt("A selected project is no longer available. Clear the selection to continue.")}
          </p>
        )}
        {missingSource && (
          <p role="alert" className="my-2 text-warning-foreground">
            {gt("A selected source is unavailable. Check access or clear the selection.")}
          </p>
        )}
        {failed && (
          <p role="alert" className="my-2 text-destructive-foreground">
            {gt("Could not read a selected source. Check access and try again.")}
          </p>
        )}
        {(apps || result) && !missing && !lostGrant ? (
          <>
            <BriefResults
              inline={!!weekday}
              edits={edits}
              manual={manual}
              results={results}
              failed={failed}
              environmentId={environmentId}
              bot={bot}
              result={result}
              apps={apps}
              access={access}
              projects={projects}
              zone={timeZone}
              onOpenThread={onOpenThread}
              onDraft={(entry, draft) =>
                setApps((current) => {
                  if (!current) return null;
                  const drafts = current.drafts.filter(
                    (item) => item.entry !== entry.id || item.source.key !== entry.source,
                  );
                  return { ...current, drafts: draft ? [draft, ...drafts] : drafts };
                })
              }
            />
            <div data-messenger="work" className="team-calls">
              <button
                type="button"
                className="team-pill"
                disabled={!canRun}
                onClick={() => void run()}
              >
                <RefreshCwIcon size={14} />
                {gt("Refresh")}
              </button>
              <button
                type="button"
                className="team-pill"
                disabled={reading}
                onClick={() => select(ids)}
              >
                {gt("Change sources")}
              </button>
              {weekday && canPlan && (
                <button
                  type="button"
                  className="team-pill"
                  onClick={() => requestMorning({ environmentId, threadId })}
                >
                  {gt("Morning plan")}
                </button>
              )}
              {!!ids.length && (
                <button
                  type="button"
                  className="team-pill quiet"
                  onClick={() =>
                    void navigate({
                      to: "/work",
                      search: {
                        env: environmentId,
                        ...(ids.length === 1 ? { project: ids[0] } : {}),
                      },
                    })
                  }
                >
                  {gt("Open Work")}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="mt-2 text-muted-foreground">
              {gt(
                "Choose what to check once. Only this host reads the selected sources. Nothing goes to a model.",
              )}
            </p>
            {edits.dirty && <HiddenReplyNotice />}
            {projects.length === 0 && !access && !showClearSelection && (
              <p className="my-2">{gt("Add a project or try the example below.")}</p>
            )}
            <div className="my-2 grid max-h-32 grid-cols-1 gap-1 overflow-y-auto">
              {projects.map((p) => (
                <label
                  key={p.id}
                  className="flex min-h-8 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 hover:bg-background"
                >
                  <Checkbox
                    checked={ids.includes(p.id)}
                    disabled={reading || (!ids.includes(p.id) && ids.length >= 12)}
                    onCheckedChange={(checked) =>
                      select(checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))
                    }
                  />
                  <span className="max-w-1/2 shrink-0 truncate">{p.title}</span>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <small dir="rtl" className="min-w-0 truncate text-muted-foreground" />
                      }
                    >
                      <bdi dir="ltr">{p.workspaceRoot}</bdi>
                    </TooltipTrigger>
                    <TooltipPopup>{p.workspaceRoot}</TooltipPopup>
                  </Tooltip>
                </label>
              ))}
            </div>
            {(access?.unavailable || sourceError) && (
              <p role="alert">
                {gt("App sources unavailable. Check the connection on this host.")}
              </p>
            )}
            {access && (
              <>
                {permitted.length > 0 && (
                  <div className="my-2 space-y-1 border-t pt-2">
                    <p className="text-xs text-muted-foreground">
                      {gt(
                        "Read only · Mail from the last 24 hours on first use, then new messages. Today’s events in {zone}. Up to 50 per source.",
                        { zone: timeZone },
                      )}
                    </p>
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="shrink-0">{gt("Time zone")}</span>
                      <Input
                        className="min-w-0 flex-1"
                        size="sm"
                        aria-label={gt("Time zone")}
                        value={timeZone}
                        disabled={reading}
                        onChange={(event) => setTimeZone(event.target.value)}
                        maxLength={100}
                      />
                    </label>
                    {permitted.map((source) => (
                      <label
                        key={source.key}
                        className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1 hover:bg-background"
                      >
                        <Checkbox
                          checked={sources.some((item) => item.key === source.key)}
                          disabled={manual || reading || googleBusy}
                          onCheckedChange={(checked) => {
                            const kept = sources.filter((item) =>
                              checked
                                ? item.kind !== source.kind && item.sample === source.sample
                                : item.key !== source.key,
                            );
                            setSelection([...kept, ...(checked ? [source] : [])].map(selectSource));
                            setSample(false);
                          }}
                        />
                        <span className="truncate">{source.label}</span>
                        <small className="truncate text-muted-foreground">
                          {source.kind === "mail" ? gt("Mail") : gt("Calendar")} · {source.account}
                        </small>
                        {source.sample && <small>{gt("Test data")}</small>}
                        {!source.sample && googleCheckFor(access, source.key)?.denied && (
                          <small className="text-warning-foreground">{gt("Access denied")}</small>
                        )}
                      </label>
                    ))}
                  </div>
                )}
                {google && (
                  <GoogleSources
                    owner={scoped ? bot : null}
                    environmentId={environmentId}
                    host={host}
                    access={access}
                    disabled={manual || reading}
                    keys={googleKeys}
                    setKeys={setGoogleKeys}
                    busy={googleBusy}
                    setBusy={setGoogleBusy}
                    onDisconnected={(key) =>
                      setSelection((current) => current.filter((s) => s.key !== key))
                    }
                    onConnected={(keys, kinds) => {
                      const live = sources.filter(
                        (item) => !item.sample && !kinds.includes(item.kind),
                      );
                      setSelection([
                        ...live.map(selectSource),
                        ...keys.map((key) => selectSource({ key })),
                      ]);
                      setSample(false);
                    }}
                  />
                )}
                {sources.length === 0 && (
                  <div className="mb-2">
                    <Button
                      size="pill"
                      variant="outline"
                      disabled={reading || googleBusy || pendingGoogle}
                      aria-pressed={manual}
                      onClick={() => {
                        setManual(!manual);
                        setSample(false);
                        setText("");
                        setSelectedTextId(undefined);
                      }}
                    >
                      {manual ? gt("Remove selected text") : gt("Use selected text or drafts")}
                    </Button>
                    {manual && (
                      <div className="mt-2 space-y-1">
                        <Textarea
                          aria-label={gt("Selected text")}
                          size="sm"
                          rows={3}
                          maxLength={4000}
                          value={text}
                          disabled={reading}
                          onChange={(event) => {
                            setText(event.target.value);
                            setSelectedTextId(undefined);
                          }}
                          placeholder={gt("Paste a message, or leave blank to open kept drafts.")}
                        />
                        <p className="text-xs text-muted-foreground">
                          {gt(
                            "Only the first 450 characters appear in the brief. No mailbox access.",
                          )}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            {sample && (
              <div className="mb-2 rounded-lg bg-background p-3">
                <strong>{gt("Example only")}</strong>
                <p>
                  {gt("Storefront needs approval for a checkout test. Docs has a failed build.")}
                </p>
              </div>
            )}
            {pendingGoogle && (
              <p role="status" className="mb-2 text-xs text-muted-foreground">
                {gt("Connect or deselect the Google sources first.")}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="pill"
                variant={pendingGoogle ? "outline" : "inverse"}
                disabled={!canRun}
                onClick={() => void run()}
              >
                {reading ? gt("Checking…") : gt("Run once")}
              </Button>
              {showClearSelection ? (
                <Button
                  size="pill"
                  variant="ghost"
                  disabled={reading || googleBusy}
                  onClick={clear}
                >
                  {gt("Clear selection")}
                </Button>
              ) : (
                <Button size="pill" variant="ghost-muted" onClick={() => setSample(!sample)}>
                  {sample ? gt("Hide example") : gt("Show example")}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
