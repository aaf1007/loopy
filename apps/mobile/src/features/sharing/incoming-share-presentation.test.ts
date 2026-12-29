import { describe, expect, it } from "@effect/vitest";

import {
  EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
  transitionIncomingSharePresentation,
} from "./incoming-share-presentation";

describe("incoming share presentation", () => {
  it("does not reopen a dismissed share when refresh returns a new object for the same id", () => {
    const presented = transitionIncomingSharePresentation(EMPTY_INCOMING_SHARE_PRESENTATION_STATE, {
      isShareSheetPresented: false,
      pendingShareIds: ["share-1"],
    });
    expect(presented.shareIdToPresent).toBe("share-1");

    const whilePresented = transitionIncomingSharePresentation(presented.state, {
      isShareSheetPresented: true,
      pendingShareIds: ["share-1"],
    });
    expect(whilePresented).toEqual({ state: presented.state, shareIdToPresent: null });

    const dismissed = transitionIncomingSharePresentation(whilePresented.state, {
      isShareSheetPresented: false,
      pendingShareIds: ["share-1"],
    });
    expect(dismissed.state.dismissedShareIds).toEqual(["share-1"]);

    expect(
      transitionIncomingSharePresentation(dismissed.state, {
        isShareSheetPresented: false,
        pendingShareIds: ["share-1"],
      }),
    ).toEqual({ state: dismissed.state, shareIdToPresent: null });
  });

  it("keeps a resumed older image selected across the project picker and Back", () => {
    const pendingShareIds = ["latest", "earlier"];
    const picker = transitionIncomingSharePresentation(
      {
        presentedShareId: "earlier",
        dismissedShareIds: ["latest"],
      },
      { pendingShareIds, isShareSheetPresented: true },
    );
    const back = transitionIncomingSharePresentation(picker.state, {
      pendingShareIds,
      isShareSheetPresented: false,
    });
    expect(back.shareIdToPresent).toBeNull();
    expect(back.state.dismissedShareIds).toEqual(["latest", "earlier"]);
  });

  it("forgets dismissal after consumption so a later handoff may reuse the id", () => {
    const dismissed = {
      presentedShareId: null,
      dismissedShareIds: ["share-1"],
    };
    const consumed = transitionIncomingSharePresentation(dismissed, {
      isShareSheetPresented: false,
      pendingShareIds: [],
    });
    expect(consumed.state).toEqual(EMPTY_INCOMING_SHARE_PRESENTATION_STATE);

    expect(
      transitionIncomingSharePresentation(consumed.state, {
        isShareSheetPresented: false,
        pendingShareIds: ["share-1"],
      }).shareIdToPresent,
    ).toBe("share-1");
  });
});
