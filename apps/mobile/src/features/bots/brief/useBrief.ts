import { RegistryContext } from "@effect/atom-react";
import { gmailFor } from "@t3tools/client-runtime/bot-jobs";
import type {
  BotBriefItem,
  BotBriefResult,
  BotSummary,
  BriefAccess,
  BriefAppsResult,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useContext, useLayoutEffect, useRef, useState } from "react";

import { isAppActive } from "../../../lib/appState";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { useAtomCommand } from "../../../state/use-atom-command";
import type { ReplyActions } from "./BriefAppCard";
import { appItems, editingIds, type ReplyEdit, type SelectedSource } from "./briefSources";
import { replyState } from "./replyState";

export type Selection = { projectIds: readonly ProjectId[]; sources: readonly SelectedSource[] };
export type BriefRequest = Selection & {
  environmentId: EnvironmentId;
  bot: BotSummary;
  access: BriefAccess | null;
  checkFixes: boolean;
  hostZone?: string;
  canReviewMail?: boolean;
  edits: readonly ReplyEdit[];
  onEdit: ReplyActions["onEdit"];
  onOpenThread: (id: ThreadId) => void;
};

const quiet = { reportFailure: false, reportDefect: false };
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function useBrief(request: BriefRequest) {
  const gt = useGT();
  const { environmentId, projectIds, sources, bot, access, edits, onEdit } = request;
  const owner = { id: bot.id, revision: bot.revision };
  const [projects, setProjects] = useState<BotBriefResult | null>(null);
  const [apps, setApps] = useState<BriefAppsResult | null>(null);
  const [zone, setZone] = useState(() => request.hostZone ?? timeZone());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const pending = useRef<AbortController | null>(null);
  const read = useAtomCommand(serverEnvironment.botsBrief, quiet);
  const readApps = useAtomCommand(serverEnvironment.botsBriefApps, quiet);
  const save = useAtomCommand(serverEnvironment.botsBriefDraft, quiet);
  const registry = useContext(RegistryContext);
  const feed =
    apps && request.checkFixes && sources.some((source) => source.kind === "mail")
      ? serverEnvironment.privateFixFeed({ environmentId, input: { kind: "home", id: bot.id } })
      : null;
  const proof = useEnvironmentQuery(feed);
  const fixes = proof.isSuccess ? (proof.data?.results ?? []) : [];
  const items = apps ? appItems(apps, access, sources, edits) : [];
  const mail = request.canReviewMail ? gmailFor(access, bot.id) : null;
  const review = { mail, canDismissMail: !!request.canReviewMail };
  const context = apps && items ? { bot, sources, apps, zone, fixes, ...review } : null;
  const failed = gt("Could not read a selected source. Check access and try again.");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A dismissed or revoked view must not navigate or clear edits when its host replies.
  useLayoutEffect(() => () => pending.current?.abort(), []);

  async function perform(action: (signal: AbortSignal) => Promise<boolean>) {
    if (pending.current || !isAppActive()) return false;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setNotice("");
    return action(controller.signal).finally(() => {
      pending.current = null;
      setBusy(false);
    });
  }

  async function fetchProjects(signal: AbortSignal, zone: string) {
    if (!projectIds.length) return null;
    const input = { ...owner, projectIds, timeZone: zone };
    const result = await read({ environmentId, input }, { signal });
    return result._tag === "Success" ? result.value : null;
  }

  async function fetchApps(signal: AbortSignal, zone: string, editing: readonly string[]) {
    if (!sources.length) return null;
    const result = await readApps(
      {
        environmentId,
        input: {
          ...owner,
          timeZone: zone,
          sources: sources.map(({ key, revision, readGrant }) => ({
            key,
            revision,
            ...(readGrant !== undefined && { readGrant }),
          })),
          editing,
        },
      },
      { signal },
    );
    return result._tag === "Success" ? result.value : null;
  }

  const run = () =>
    perform(async (signal) => {
      const nextZone = request.hostZone ?? timeZone();
      setApps(null);
      setProjects(null);
      const [work, records] = await Promise.all([
        fetchProjects(signal, nextZone),
        fetchApps(signal, nextZone, editingIds(edits, sources)),
      ]);
      if (signal.aborted || !isAppActive()) return false;
      setZone(nextZone);
      setProjects(work);
      setApps(records);
      // The sheet can unmount mid-write when the phone sleeps. Trust a fresh, scoped read before clearing an edit.
      if (records && edits.length) {
        for (const item of appItems(records, access, sources, edits) ?? []) {
          const { saved, edit } = item;
          if (
            saved &&
            edit &&
            saved.version > edit.version &&
            saved.text === edit.text &&
            saved.entryRevision === edit.entryRevision &&
            saved.calendarContext === edit.calendarContext &&
            !!saved.checkoutChecked === (edit.evidence !== null)
          )
            onEdit(item, null);
        }
      }
      if ((!work && projectIds.length) || (!records && sources.length)) setNotice(failed);
      return true;
    });

  const open = (target: BotBriefItem) =>
    perform(async (signal) => {
      if (edits.length) {
        setNotice(gt("Keep or discard your edits before opening a thread."));
        return false;
      }
      const work = await fetchProjects(signal, zone);
      if (signal.aborted || !isAppActive()) return false;
      setProjects(work);
      if (
        !work?.items.some(
          (row) =>
            row.threadId === target.threadId &&
            row.projectId === target.projectId &&
            row.reason === target.reason &&
            row.updatedAt === target.updatedAt,
        )
      ) {
        setNotice(work ? gt("This decision changed. Review the latest brief.") : failed);
        return false;
      }
      request.onOpenThread(target.threadId);
      return true;
    });

  const onSave: ReplyActions["onSave"] = (item, input, reviewKey) =>
    perform(async (signal) => {
      // Saving can race a desktop edit, an account switch or a moved meeting. Only IDs go into this read.
      const ids = new Set([item.id, ...editingIds(edits, sources)]);
      for (const row of items ?? []) {
        if (row.source.kind === "mail" && !row.saved) ids.add(row.id);
      }
      const nextZone = request.hostZone ?? timeZone();
      const [fresh, work] = await Promise.all([
        fetchApps(signal, nextZone, [...ids].slice(0, 100)),
        // The host's offsets only fit the zone they were read for.
        nextZone === zone ? projects : fetchProjects(signal, nextZone),
      ]);
      if (signal.aborted || !isAppActive()) return false;
      setZone(nextZone);
      setProjects(work);
      setApps(fresh);
      const next =
        fresh &&
        appItems(fresh, access, sources, edits)?.find(
          (row) => row.source.key === item.source.key && row.id === item.id,
        );
      const live = feed && registry.get(feed);
      const latest = live?._tag === "Success" ? live.value.results : [];
      const approval = input.change.type === "confirmMail";
      const state =
        fresh &&
        next &&
        replyState(next, {
          bot,
          apps: fresh,
          sources,
          zone: nextZone,
          fixes: latest,
          ...review,
        });
      if (
        !fresh ||
        !state ||
        state.reviewKey !== reviewKey ||
        (approval && !state.confirm) ||
        (input.change.type === "dismissMail" && !state.dismiss)
      ) {
        setNotice(gt("The source or draft changed. Review it before trying again."));
        return false;
      }
      const result = await save({ environmentId, input }, { signal });
      if (signal.aborted || !isAppActive()) return false;
      if (result._tag === "Failure") {
        setApps(null);
        setNotice(
          approval
            ? gt("No confirmation. Check Gmail before trying again.")
            : gt("Couldn’t confirm the change. Run the brief again to check your draft."),
        );
        return false;
      }
      const others = fresh.drafts.filter(
        (draft) => draft.entry !== item.id || draft.source.key !== item.source.key,
      );
      setApps({ ...fresh, drafts: result.value ? [result.value, ...others] : others });
      onEdit(item, null);
      if (!approval && input.change.type !== "dismissMail")
        setNotice(result.value ? gt("Kept on this host") : gt("Discarded"));
      return true;
    });

  return {
    run,
    open,
    context,
    items: items ?? [],
    hasResult: !!(projects || apps),
    projects,
    unavailableProjects: projects?.unavailable ?? projectIds,
    busy,
    onSave,
    zone,
    notice: items ? notice : gt("Sources changed. Refresh before using this brief."),
    reset: () => {
      setProjects(null);
      setApps(null);
      setNotice("");
    },
  };
}
