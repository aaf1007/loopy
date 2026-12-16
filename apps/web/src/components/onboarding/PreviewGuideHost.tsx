import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { lazy, Suspense } from "react";

import { useCommandPaletteStore } from "../../commandPaletteStore";
import { persistClientSettingsPatch, useClientSettings } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { isWorkspaceTourRoute } from "../workspaceTour/workspaceTourState";

// Preview ships after each green merge. Only a new walkthrough should interrupt returning users.
export const PREVIEW_GUIDE_EDITION = 1;
const PreviewGuide = lazy(() => import("./PreviewGuide"));
const requestedAtom = Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel("preview-guide:open"));

export function openPreviewGuide(): void {
  appAtomRegistry.set(requestedAtom, true);
}

export function PreviewGuideHost({ pathname }: { readonly pathname: string }) {
  const requested = useAtomValue(requestedAtom);
  const paletteOpen = useCommandPaletteStore((state) => state.open);
  const unseen = useClientSettings(
    (settings) => (settings.previewGuideSeen ?? 0) < PREVIEW_GUIDE_EDITION,
  );
  const ready = useClientSettings(
    (settings) =>
      settings.onboardingCompletedAt !== null && settings.workspaceTour?.status !== "active",
  );

  const showAfterSetup = unseen && ready && !paletteOpen && isWorkspaceTourRoute(pathname);
  if (!requested && !showAfterSetup) return null;

  function dismiss() {
    if (unseen) void persistClientSettingsPatch({ previewGuideSeen: PREVIEW_GUIDE_EDITION });
    appAtomRegistry.set(requestedAtom, false);
  }

  return (
    <Suspense fallback={null}>
      <PreviewGuide onDismiss={dismiss} />
    </Suspense>
  );
}
