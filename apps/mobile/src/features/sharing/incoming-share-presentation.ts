export interface IncomingSharePresentationState {
  readonly presentedShareId: string | null;
  readonly dismissedShareIds: readonly string[];
}

export interface IncomingSharePresentationTransition {
  readonly state: IncomingSharePresentationState;
  readonly shareIdToPresent: string | null;
}

export const EMPTY_INCOMING_SHARE_PRESENTATION_STATE: IncomingSharePresentationState = {
  presentedShareId: null,
  dismissedShareIds: [],
};

export function transitionIncomingSharePresentation(
  state: IncomingSharePresentationState,
  input: {
    readonly isShareSheetPresented: boolean;
    readonly pendingShareIds: readonly string[];
  },
): IncomingSharePresentationTransition {
  const { pendingShareIds, isShareSheetPresented } = input;
  const head = pendingShareIds[0];
  if (!head) return { state: EMPTY_INCOMING_SHARE_PRESENTATION_STATE, shareIdToPresent: null };

  // Keep Back sticky across other shares, but let a later import reuse a consumed ID.
  const dismissedShareIds = state.dismissedShareIds.filter((id) => pendingShareIds.includes(id));
  const shown = state.presentedShareId;
  if (shown && (!isShareSheetPresented || shown !== head) && pendingShareIds.includes(shown)) {
    dismissedShareIds.push(shown);
  }
  const present = !isShareSheetPresented && !dismissedShareIds.includes(head);
  return {
    state: {
      presentedShareId: present || (isShareSheetPresented && shown === head) ? head : null,
      dismissedShareIds,
    },
    shareIdToPresent: present ? head : null,
  };
}
