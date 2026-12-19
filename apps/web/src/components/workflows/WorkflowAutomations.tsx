import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import type { EnvironmentId, ProjectId, StudioAutomationItem } from "@t3tools/contracts";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { CopyIcon, ZapIcon } from "lucide-react";
import { useState } from "react";
import { requestConfirmDialog } from "../../confirmDialog";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { useProject } from "../../state/entities";
import { useEnvironmentHttpBaseUrl } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { studioAutomationLabel } from "../studio/studioAutomation.logic";
import { Alert, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Input } from "../ui/input";
import { stackedThreadToast, toastManager } from "../ui/toast";

type Props = { environmentId: EnvironmentId; projectId?: ProjectId };

export function WorkflowAutomations({ environmentId, projectId }: Props) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.studioAutomations({
      environmentId,
      input: projectId ? { projectId } : {},
    }),
  );
  const list = query.data;
  if (!list) {
    return query.error ? (
      <p role="alert" className="p-4 text-sm text-destructive">
        {query.error}
      </p>
    ) : null;
  }
  return (
    <div className="grid gap-3 p-4">
      {!list.enabled && (
        <Alert variant="warning">
          <AlertDescription>
            {gt("Turn on Workflows in Labs. Until then nothing here runs by itself.")}
          </AlertDescription>
        </Alert>
      )}
      {list.items.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ZapIcon />
            </EmptyMedia>
            <EmptyTitle>{gt("No automatic triggers")}</EmptyTitle>
            <EmptyDescription>
              {gt(
                "Give a visual workflow’s trigger a schedule, GitHub or webhook start and save it. It appears here to activate.",
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="grid gap-2">
          {list.items.map((item) => (
            <AutomationRow
              key={`${item.projectId}/${item.workflowId}`}
              environmentId={environmentId}
              item={item}
              timeZone={list.timeZone}
              enabled={list.enabled}
              showProject={!projectId}
              refresh={query.refresh}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function AutomationRow({
  environmentId,
  item,
  timeZone,
  enabled,
  showProject,
  refresh,
}: {
  environmentId: EnvironmentId;
  item: StudioAutomationItem;
  timeZone: string;
  enabled: boolean;
  showProject: boolean;
  refresh: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const project = useProject(showProject ? { environmentId, projectId: item.projectId } : null);
  const canOperate = useAtomValue(
    serverEnvironment.studioAutomationActivate.permissionAtom(environmentId),
  );
  const activate = useAtomCommand(serverEnvironment.studioAutomationActivate, {
    reportFailure: false,
  });
  const disable = useAtomCommand(serverEnvironment.studioAutomationDisable, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const { projectId, workflowId, state, trigger } = item;
  const target = { projectId, workflowId };
  const switchedOn = state !== "inactive";
  // A run refused at fire time (a linked workflow or the model changed) needs a fresh activation.
  const stale = state === "changed" || (state === "active" && !!item.lastError);
  const canActivate =
    enabled && canOperate && !!trigger && !item.archived && (state === "inactive" || stale);
  const time = (at: string) => formatDateTimeTimestamp(at, timestampFormat);

  async function run(action: () => Promise<AtomCommandResult<unknown, unknown>>, failed: string) {
    setBusy(true);
    const result = await action();
    setBusy(false);
    refresh();
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: failed,
          description: failure instanceof Error ? failure.message : undefined,
        }),
      );
    }
  }
  async function turnOn() {
    const question = gt("Run “{name}” automatically?", { name: item.name });
    const detail = gt(
      "It runs this saved version with the model chosen now, without asking, until you turn it off. Saving again pauses it until you activate it again.",
    );
    const confirmed =
      (await requestConfirmDialog(`${question}\n${detail}`)) ??
      window.confirm(`${question} ${detail}`);
    if (!confirmed) return;
    await run(
      () => activate({ environmentId, input: { ...target, revision: item.revision } }),
      gt("Could not activate this automation"),
    );
  }

  return (
    <li className="grid gap-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="min-w-0 truncate">{item.name}</strong>
        {showProject && project && (
          <span className="truncate text-xs text-muted-foreground">{project.title}</span>
        )}
        <Badge
          variant={state === "active" ? "success" : state === "changed" ? "warning" : "outline"}
        >
          {state === "active"
            ? gt("Active")
            : state === "changed"
              ? gt("Paused: changed since activation")
              : gt("Off")}
        </Badge>
        <span className="ms-auto flex gap-2">
          {canActivate && (
            <Button size="sm" disabled={busy} onClick={() => void turnOn()}>
              {stale ? gt("Activate again") : gt("Activate")}
            </Button>
          )}
          {canOperate && switchedOn && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run(
                  () => disable({ environmentId, input: target }),
                  gt("Could not turn off this automation"),
                )
              }
            >
              {gt("Turn off")}
            </Button>
          )}
        </span>
      </div>
      <p className="text-muted-foreground">
        {trigger
          ? studioAutomationLabel(trigger, timestampFormat, timeZone, messages, locale)
          : item.archived
            ? gt("Archived")
            : gt("No automatic trigger")}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {state === "active" && item.model && (
          <>
            <dt>{gt("Model")}</dt>
            <dd className="truncate">{item.model.model}</dd>
          </>
        )}
        {item.nextRunAt && (
          <>
            <dt>{gt("Next run")}</dt>
            <dd>{time(item.nextRunAt)}</dd>
          </>
        )}
        {item.lastRunAt && (
          <>
            <dt>{gt("Last run")}</dt>
            <dd>{time(item.lastRunAt)}</dd>
          </>
        )}
      </dl>
      {item.lastError && (
        <p role="alert" className="text-xs text-destructive">
          {item.lastError}
        </p>
      )}
      {item.hook && (
        <HookField
          environmentId={environmentId}
          item={item}
          hook={item.hook}
          refresh={refresh}
          canRotate={canOperate}
        />
      )}
    </li>
  );
}

function HookField({
  environmentId,
  item,
  hook,
  refresh,
  canRotate,
}: {
  environmentId: EnvironmentId;
  item: StudioAutomationItem;
  hook: NonNullable<StudioAutomationItem["hook"]>;
  refresh: () => void;
  canRotate: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const rotate = useAtomCommand(serverEnvironment.studioAutomationRotateHook, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "webhook URL",
      unavailableMessage: msg("Clipboard API is unavailable while copying webhook URL."),
      failureMessage: msg("Failed to copy webhook URL to the clipboard."),
    },
  });
  const { address, copyable, note } = webhookAddress(hook, httpBaseUrl, messages);
  async function rotateUrl() {
    const question = gt("Rotate this webhook URL?");
    const detail = gt("The current URL stops working.");
    const confirmed =
      (await requestConfirmDialog(`${question}\n${detail}`, { variant: "destructive" })) ??
      window.confirm(`${question} ${detail}`);
    if (!confirmed) return;
    setBusy(true);
    const result = await rotate({
      environmentId,
      input: { projectId: item.projectId, workflowId: item.workflowId },
    });
    setBusy(false);
    refresh();
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({ type: "error", title: gt("Could not rotate webhook URL") }),
      );
    }
  }
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-2">
        <Input
          readOnly
          aria-label={gt("Webhook URL")}
          value={address}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!copyable}
          onClick={() => copyToClipboard(address, undefined)}
        >
          <CopyIcon />
          {isCopied ? gt("Copied") : gt("Copy")}
        </Button>
        {canRotate && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void rotateUrl()}>
            {gt("Rotate")}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {[
          item.state === "active"
            ? gt(
                "Each request starts one run. A repeated Idempotency-Key or forge delivery ID starts nothing new.",
              )
            : gt("Refused until it is active."),
          note,
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
    </div>
  );
}
