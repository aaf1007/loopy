import type { InlineSkill } from "@t3tools/shared/inlineSkills";
import type { OrchestrationV2SearchThreadResult, ScopedThreadRef } from "@t3tools/contracts";
import {
  stepThreadFindIndex,
  type ThreadFindStart,
} from "@t3tools/client-runtime/state/thread-find";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { setThreadFindEntry } from "./threadFind";
import { finishThreadMessageJump, requestThreadMessageJump } from "./threadMessageJump";

const QUERY_DEBOUNCE_MS = 100;
const CONTENT_REFRESH_MS = 300;

/**
 * The server's search of one thread and the match the reader is on. Mounted only while find is
 * open. The feed moves once per typed query or step; a refresh from new content only recounts.
 */
export function useThreadFind(props: {
  readonly thread: ScopedThreadRef;
  readonly progressive: boolean;
  readonly skills: ReadonlyArray<InlineSkill>;
  /** Changes with the conversation, which reruns the search. */
  readonly content: unknown;
  /** Where a new query starts: the first entry in view. */
  readonly readStart: () => ThreadFindStart | undefined;
}) {
  const { environmentId, threadId } = props.thread;
  const threadKey = scopedThreadKey(environmentId, threadId);
  const { themeAppearance } = useAppearancePreferences();
  const [request, setRequest] = useState<{
    readonly query: string;
    readonly start: ThreadFindStart | undefined;
    /** The match stepped to; null until the first step, while the server picks from `start`. */
    readonly index: number | null;
    readonly navigationId: number;
  }>({ query: "", start: undefined, index: null, navigationId: 0 });
  const query = request.query.trim();
  const settledQuery = useDebouncedValue(query, QUERY_DEBOUNCE_MS);
  const searching = query.length > 0 && query === settledQuery;
  const target = {
    environmentId,
    input: {
      threadId,
      query,
      theme: themeAppearance,
      skills: props.skills.map(({ name, displayName }) => ({ name, displayName })),
      ...(request.index !== null
        ? { index: request.index }
        : request.start
          ? { start: request.start }
          : {}),
    },
  };
  const result = useEnvironmentQuery(
    !searching
      ? null
      : props.progressive
        ? orchestrationEnvironment.threadFindProgressive(target)
        : orchestrationEnvironment.threadFind(target),
  );
  // Each step is a new request; the last count stays up until it answers.
  const [answer, setAnswer] = useState<{
    readonly query: string;
    readonly data: OrchestrationV2SearchThreadResult;
  } | null>(null);
  if (result.data !== null && (answer?.data !== result.data || answer.query !== query)) {
    setAnswer({ query, data: result.data });
  }
  const data = result.error === null && answer?.query === query ? answer.data : null;
  const counting = data?.complete === false;
  const count = data?.totalMatches ?? 0;
  const activeIndex =
    result.data === null && request.index !== null ? request.index : (data?.activeIndex ?? 0);
  const entryId = data?.match?.entryId ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the match to the feed, which marks it outside this subtree
  useEffect(() => setThreadFindEntry(threadKey, entryId), [threadKey, entryId]);

  const landedNavigation = useRef(0);
  const answered = result.data !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list once the server answers the current query or step
  useEffect(() => {
    if (!answered || landedNavigation.current === request.navigationId) return;
    if (entryId === null && counting) return;
    landedNavigation.current = request.navigationId;
    if (entryId !== null) requestThreadMessageJump(threadKey, entryId);
  }, [answered, counting, entryId, request.navigationId, threadKey]);

  const searchedContent = useRef(props.content);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshForContent = useEffectEvent(() => {
    // The search that is still running reschedules this when it settles.
    if (!searching || result.isPending || result.error !== null) return;
    searchedContent.current = props.content;
    // Stay on this match by its entry: new content can shift its index or put another one first.
    const match = data?.match;
    if (
      match &&
      (request.index !== null ||
        request.start?.entryId !== match.entryId ||
        request.start.occurrence !== match.occurrence)
    ) {
      const start = { entryId: match.entryId, occurrence: match.occurrence };
      setRequest((current) => ({ ...current, start, index: null }));
    } else {
      result.refresh();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- throttles a server search to follow streamed conversation content
  useEffect(() => {
    if (!searching || result.isPending || refreshTimer.current !== null) return;
    if (searchedContent.current === props.content) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      refreshForContent();
    }, CONTENT_REFRESH_MS);
  }, [props.content, result.isPending, searching]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the refresh timer when find closes
  useEffect(
    () => () => {
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
      refreshTimer.current = null;
    },
    [],
  );

  return {
    query: request.query,
    count,
    counting,
    activeIndex,
    entryId,
    status:
      query.length === 0
        ? null
        : result.error !== null
          ? ("error" as const)
          : data === null
            ? ("loading" as const)
            : null,
    retry: result.refresh,
    onQueryChange: (next: string) => {
      finishThreadMessageJump(threadKey);
      const start = props.readStart();
      setRequest((current) => ({
        query: next,
        start,
        index: null,
        navigationId: current.navigationId + 1,
      }));
    },
    step: (delta: number) => {
      if (count === 0 || counting) return;
      setRequest((current) => ({
        ...current,
        index: stepThreadFindIndex(current.index ?? activeIndex, count, delta),
        navigationId: current.navigationId + 1,
      }));
    },
  };
}
