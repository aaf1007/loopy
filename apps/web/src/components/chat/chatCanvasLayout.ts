import {
  clampPreviewMiniPlayerPosition,
  resolvePreviewMiniPlayerFrame,
  type PreviewMiniPlayerFrame,
  type PreviewMiniPlayerObstacles,
} from "../preview/previewMiniPlayerLayout";
import type {
  PreviewMiniPlayerPosition,
  PreviewMiniPlayerSize,
  PreviewMiniPlayerState,
} from "~/previewMiniPlayerStore";

export interface ChatCanvasPreview {
  readonly key: string;
  readonly width: number | null;
  readonly position: PreviewMiniPlayerPosition | null;
  readonly source: PreviewMiniPlayerSize;
  readonly lastInteraction?: PreviewMiniPlayerState["lastInteraction"];
}

const GAP = 12;
export const DETAILS_CARD_CLEARANCE = 32;

export function resolveChatCanvasLayout({
  container,
  preview,
  padding = 48,
  maxChatWidth = 768,
  minChatWidth = 640,
  composerHeight = 0,
  detailsCard = null,
  findBar = null,
}: {
  container: PreviewMiniPlayerSize;
  preview: ChatCanvasPreview | null;
  padding?: number;
  maxChatWidth?: number;
  minChatWidth?: number;
  composerHeight?: number;
  detailsCard?: PreviewMiniPlayerObstacles["detailsCard"];
  findBar?: PreviewMiniPlayerObstacles["detailsCard"];
}) {
  const centeredWidth = Math.max(0, Math.min(maxChatWidth, container.width - padding * 2));
  const laneRight = detailsCard
    ? detailsCard.left - DETAILS_CARD_CLEARANCE
    : container.width - padding;
  const normalWidth = Math.max(0, Math.min(centeredWidth, laneRight - padding));
  const canvasCenterLeft = (container.width - normalWidth) / 2;
  const normalLeft = Math.max(padding, Math.min(canvasCenterLeft, laneRight - normalWidth));
  let chat = {
    left: normalLeft,
    width: normalWidth,
    insetStart: 0,
    insetEnd: Math.max(0, container.width - normalLeft * 2 - normalWidth),
  };
  let frame: PreviewMiniPlayerFrame | null = null;
  let overlapsChat = false;
  if (preview && container.width > 0 && container.height > 0) {
    const areaAboveComposer = (lift: number) => ({
      ...container,
      height: Math.max(GAP * 2 + 1, container.height - composerHeight * lift),
    });
    const placeIn = (area: PreviewMiniPlayerSize): PreviewMiniPlayerFrame => {
      const placed = resolvePreviewMiniPlayerFrame({ ...preview, container: area });
      return preview.position ? placed : { ...placed, y: area.height - placed.height - GAP };
    };
    frame = placeIn(container);
    const normalRight = normalLeft + normalWidth;
    const readableX = padding + minChatWidth + GAP;
    const clearLeftX = Math.max(GAP, normalLeft - GAP - frame.width);
    // Chat makes room while a readable lane fits left of the preview. Past that it retraces the
    // same path back to rest, so a preview crossing the chat never makes it jump.
    const yieldX = (x: number) => Math.max(x, readableX, normalRight + GAP + clearLeftX - x);
    if (preview.lastInteraction === "resize" && frame.x > clearLeftX) {
      const laneWidth = Math.min(normalWidth, minChatWidth);
      const transitionWidth = Math.max(GAP, normalWidth - laneWidth);
      const lift = Math.min(
        1,
        Math.max(0, (padding + normalWidth + GAP - frame.x) / transitionWidth),
      );
      if (lift > 0) frame = placeIn(areaAboveComposer(lift));
    }
    // The card folds under a preview that could only avoid it by covering chat.
    const avoidedCard =
      detailsCard &&
      preview.lastInteraction !== "resize" &&
      detailsCard.left - GAP - frame.width >= readableX
        ? detailsCard
        : null;
    const obstacles = {
      detailsCard:
        avoidedCard && findBar
          ? {
              left: Math.min(avoidedCard.left, findBar.left),
              right: Math.max(avoidedCard.right, findBar.right),
              bottom: Math.max(avoidedCard.bottom, findBar.bottom),
            }
          : (avoidedCard ?? findBar),
      composer: null,
    };
    frame = {
      ...frame,
      ...clampPreviewMiniPlayerPosition(frame, container, frame, obstacles),
    };
    const edge = yieldX(frame.x);
    if (edge < normalRight + GAP) {
      const width = Math.min(maxChatWidth, edge - GAP - padding);
      const left = Math.min(normalLeft, edge - GAP - width);
      chat = {
        left,
        width,
        insetStart: 0,
        insetEnd: Math.max(0, container.width - left * 2 - width),
      };
    }
    overlapsChat =
      frame.x < chat.left + chat.width + GAP && frame.x + frame.width + GAP > chat.left;
    if (overlapsChat) {
      const area = areaAboveComposer(1);
      const player = placeIn({ ...area, height: area.height - (findBar?.bottom ?? 0) });
      const wanted = preview.position ?? { x: player.x, y: area.height };
      frame = {
        ...player,
        ...clampPreviewMiniPlayerPosition(wanted, area, player, obstacles),
      };
    }
  }
  const overlapsDetailsCard = Boolean(
    frame &&
    detailsCard &&
    frame.x < detailsCard.right &&
    frame.x + frame.width > detailsCard.left &&
    frame.y < detailsCard.bottom,
  );
  return { chat, frame, overlapsChat, overlapsDetailsCard };
}
