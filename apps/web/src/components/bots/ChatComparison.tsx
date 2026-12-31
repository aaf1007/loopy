import { classifyMarkdownImageSource } from "@t3tools/shared/markdownLinks";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import { fileDisplayName, workspaceRelativeFilePath } from "@t3tools/shared/path";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ExpandIcon, ImageIcon } from "lucide-react";
import { useState } from "react";
import { markdownTree } from "~/markdown/wordsHast";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { ChatResultButton, type ChatResultInfo } from "./ChatResult";
import { ChatMarkdownAssetImage } from "../chat/ChatMarkdownMedia";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";

function frame(value: string, cwd: string) {
  const source = classifyMarkdownImageSource(value, cwd);
  if (
    source._tag !== "WorkspaceFile" ||
    workspaceRelativeFilePath(source.path, cwd) === null ||
    mediaKindFromPath(source.path) !== "image"
  )
    return;
  return { path: source.path, ...(source.relative && { hostOnly: true as const }) };
}

export function comparisonFrames(text: string, cwd: string | undefined) {
  if (!cwd || text.length > 100_000) return;
  const pair =
    /\n!\[before\]\(([^()\s]+)(?: "[^"\r\n]+")?\)\s+!\[after\]\(([^()\s]+)(?: "[^"\r\n]+")?\)\s*$/i.exec(
      text,
    );
  if (!pair || !text.slice(0, pair.index).trim()) return;
  const before = frame(pair[1]!, cwd);
  const after = frame(pair[2]!, cwd);
  if (!before || !after || before.path === after.path) return;

  // A fenced example or an escaped image can end with the same two lines.
  const images = markdownTree(text).children.flatMap((block) =>
    block.type === "element" && block.tagName === "p"
      ? block.children.filter((node) => node.type === "element" && node.tagName === "img")
      : [],
  );
  if (
    images.length !== 2 ||
    images.some(
      (node, index) =>
        node.type !== "element" ||
        node.properties.src !== pair[index + 1] ||
        String(node.properties.alt).toLowerCase() !== (index === 0 ? "before" : "after"),
    )
  )
    return;
  const captions = images.map((node) =>
    node.type === "element" && typeof node.properties.title === "string"
      ? node.properties.title
      : null,
  );
  return { text: text.slice(0, pair.index).trimEnd(), cwd, frames: [before, after], captions };
}

export function ChatComparison({
  comparison,
  result,
  threadRef,
  onImageExpand,
  workspace,
}: {
  workspace?: boolean;
  result: ChatResultInfo;
  comparison: NonNullable<ReturnType<typeof comparisonFrames>>;
  threadRef: ScopedThreadRef;
  onImageExpand: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const [selected, setSelected] = useState(1);
  const [open, setOpen] = useState(false);
  const labels = [gt("Before"), gt("After")];
  const scene = (large: boolean) => (
    <div data-image-gallery className="chat-comparison">
      {comparison.frames.map((source, index) => (
        <div
          className="absolute inset-0"
          key={source.path}
          inert={selected !== index}
          style={{ visibility: selected === index ? "visible" : "hidden" }}
        >
          <ChatMarkdownAssetImage
            environmentId={threadRef.environmentId}
            resource={{ _tag: "media-file", threadId: threadRef.threadId, ...source }}
            alt={labels[index]!}
            workspaceRoot={comparison.cwd}
            framed={false}
            style={{ width: "100%", height: "100%", maxWidth: "100%", maxHeight: "100%" }}
            onImageExpand={large ? onImageExpand : () => setOpen(true)}
          />
        </div>
      ))}
      <div className="chat-comparison-switch">
        {labels.map((label, index) => (
          <button
            key={label}
            type="button"
            aria-pressed={selected === index}
            onClick={() => setSelected(index)}
          >
            {label}
          </button>
        ))}
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute grid size-7.5 place-items-center rounded-full text-white"
      >
        <ExpandIcon size={15} />
      </span>
    </div>
  );
  return (
    <>
      {workspace ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-h-8.5 cursor-pointer items-center justify-center gap-2 rounded-full bg-(--chat-hover) px-2 py-1.5 font-semibold hover:bg-(--chat-press)"
        >
          <ImageIcon size={16} />
          {gt("Compare frames")}
        </button>
      ) : (
        scene(false)
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup variant="messenger" data-comparison="">
          <DialogTitle>
            <span className="block truncate">{result.title || gt("Preview")}</span>
          </DialogTitle>
          <div className="messenger-dialog-body">
            {scene(true)}
            <p aria-live="polite" className="my-3 break-words text-(--chat-sub)">
              {labels[selected]} ·{" "}
              {comparison.captions[selected] ?? fileDisplayName(comparison.frames[selected]!.path)}
            </p>
            <ChatResultButton
              result={{
                ...result,
                open: () => {
                  setOpen(false);
                  result.open();
                },
              }}
            />
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
