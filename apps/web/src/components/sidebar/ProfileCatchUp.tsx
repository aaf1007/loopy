import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowRightIcon, ChevronRightIcon, HistoryIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { refreshProjectProfiles } from "../../projectProfileStorage";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { useUiStateStore } from "../../uiStateStore";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { recapRows } from "./profileCatchUp.logic";
import { readProfileActivity, watchProfileVisits, type ProfileReview } from "./profileVisits";

type Navigate = (ref: ScopedThreadRef) => unknown;
type Row = ProfileReview["rows"][number];

function Review({ review, navigate }: { review: ProfileReview; navigate: Navigate }) {
  const gt = useGT();
  const format = useClientSettings((settings) => settings.timestampFormat);
  const [dismissed, setDismissed] = useState(false);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { profile, recap, rows, partial } = review;
  const next = rows.find((row) => row.actionable);
  const highlight = next ?? rows[0];
  const expanded = review.offered && !dismissed && Boolean(highlight);
  const title = gt("While you were away");
  const labels = {
    approval: gt("Pending Approval"),
    input: gt("Awaiting Input"),
    request: gt("Guest Request"),
    limited: gt("Usage limit reached"),
    failed: gt("Failed"),
    completed: gt("Completed"),
    pullRequest: gt("Pull request updated"),
    checksFailed: gt("Checks failed"),
    ready: gt("Ready to merge", { $context: "work group: pull request" }),
    closed: gt("Closed", { $context: "pull request state" }),
    merged: gt("Merged", { $context: "pull request state" }),
  };

  function jump(row: Row) {
    const state = refreshProjectProfiles(useUiStateStore.getState());
    const current = state.projectProfiles.find((item) => item.id === profile.id);
    if (!current || state.activeProjectProfileId !== current.id) return;
    const fresh = recapRows(recap, readProfileActivity(current)).rows;
    const target = fresh.find(
      (item) =>
        item.key === row.key &&
        item.kind === row.kind &&
        item.thread.environmentId === row.thread.environmentId &&
        item.thread.projectId === row.thread.projectId &&
        item.thread.id === row.thread.id &&
        (!row.actionable || item.actionable),
    );
    if (!target) return;
    setOpen(false);
    setDismissed(true);
    void navigate(scopeThreadRef(target.thread.environmentId, target.thread.id));
  }

  if (!rows.length && !partial) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) setDismissed(true);
        setOpen(value);
      }}
    >
      <div
        className={expanded ? "mt-1 rounded-lg border border-sidebar-border p-2" : "flex min-w-0"}
      >
        {expanded && (
          <div className="flex items-center gap-2 text-xs font-medium">
            <HistoryIcon className="size-3.5 shrink-0" />
            <span role="status" className="min-w-0 flex-1 wrap-anywhere">
              {title}
            </span>
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={gt("Dismiss")}
              onClick={() => {
                trigger.current?.focus();
                setDismissed(true);
              }}
            >
              <XIcon />
            </Button>
          </div>
        )}
        {expanded && highlight && (
          <div className="my-1 truncate text-xs text-muted-foreground">
            {labels[highlight.kind]} · {highlight.title}
          </div>
        )}
        <div className="flex min-w-0 items-center gap-1">
          <DialogTrigger
            ref={trigger}
            render={
              <Button
                variant={expanded ? "link" : "ghost-muted"}
                size="compact"
                className="min-w-0 max-w-full shrink"
              />
            }
          >
            {!expanded && <HistoryIcon />}
            <span className="truncate">{expanded ? gt("Review changes") : title}</span>
          </DialogTrigger>
          {expanded && (
            <span className="text-xs tabular-nums text-muted-foreground">{rows.length}</span>
          )}
          {expanded && next && (
            <Button
              size="icon-xs"
              variant="ghost"
              className="ml-auto"
              aria-label={gt("Jump to next action")}
              title={gt("Jump to next action")}
              onClick={() => jump(next)}
            >
              <ArrowRightIcon />
            </Button>
          )}
        </div>
      </div>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {profile.name} ·{" "}
            {formatDateTimeTimestamp(new Date(recap.returnedAt).toISOString(), format)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {[true, false].map((pending) => {
            const items = rows.filter((row) => row.pending === pending);
            if (!items.length) return null;
            return (
              <section key={String(pending)}>
                <h3 className="mb-1 text-xs font-semibold text-muted-foreground">
                  {pending
                    ? gt("Needs you", { $context: "work group: threads waiting on the user" })
                    : gt("Since you left")}
                </h3>
                <ul>
                  {items.map((row) => (
                    <li key={row.kind + row.key}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        onClick={() => jump(row)}
                      >
                        <span className="min-w-0 flex-1 truncate">{row.title}</span>
                        <span className="max-w-1/2 text-end text-xs text-muted-foreground">
                          {labels[row.kind]}
                        </span>
                        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          <p className="text-xs text-muted-foreground">
            {partial
              ? gt("Some activity is unavailable. Only recent changes are shown.")
              : gt("Based on the latest run and linked pull requests in each thread.")}
          </p>
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>{gt("Dismiss")}</DialogClose>
          {next && (
            <DialogAction onClick={() => jump(next)}>{gt("Jump to next action")}</DialogAction>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function ProfileCatchUp({ navigate }: { navigate: Navigate }) {
  const [review, setReview] = useState<ProfileReview | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- profile selection and window lifetime define the visit, including switches batched by React
  useEffect(() => watchProfileVisits(setReview), []);
  return (
    review && (
      <Review
        key={review.profile.id + ":" + review.recap.returnedAt}
        review={review}
        navigate={navigate}
      />
    )
  );
}
