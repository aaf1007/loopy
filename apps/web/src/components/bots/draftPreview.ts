import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useId } from "react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";

type BriefHint = { environmentId: EnvironmentId; botId: string; label: string; attention: boolean };
export const briefHintAtom = Atom.make<BriefHint | null>(null).pipe(
  Atom.withLabel("bot-brief-hint"),
  Atom.keepAlive,
);
export function useBriefHint({ environmentId, botId, label, attention }: BriefHint) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sidebar only shows this label while its private preview is mounted
  useEffect(() => {
    const hint = { environmentId, botId, label, attention };
    appAtomRegistry.set(briefHintAtom, hint);
    return () => {
      if (appAtomRegistry.get(briefHintAtom) === hint) appAtomRegistry.set(briefHintAtom, null);
    };
  }, [environmentId, botId, label, attention]);
}

const editing = Atom.make<{ owner: string; key: string; preview: string } | null>(null).pipe(
  Atom.withLabel("bot-draft-preview"),
  Atom.keepAlive,
);

const snippet = (text?: string) => text?.trim().slice(0, 80) ?? "";

export function useDraftPreview(key: string | null) {
  const focused = useAtomValue(editing);
  return useComposerDraftStore((state) => {
    if (!key) return "";
    const prompt = state.draftsByThreadKey[key]?.prompt;
    if (!prompt) return "";
    return focused?.key === key ? focused.preview : snippet(prompt);
  });
}

function release(owner: string, key: string | null) {
  if (!key) return;
  const current = appAtomRegistry.get(editing);
  if (current?.owner === owner && current.key === key) appAtomRegistry.set(editing, null);
}

export function useDraftPreviewFocus(key: string | null) {
  const owner = useId();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replacing the editor can unmount it without a DOM blur
  useEffect(() => () => release(owner, key), [owner, key]);
  return {
    hold() {
      if (!key) return;
      const preview = snippet(useComposerDraftStore.getState().draftsByThreadKey[key]?.prompt);
      appAtomRegistry.set(editing, { owner, key, preview });
    },
    release: () => release(owner, key),
  };
}
