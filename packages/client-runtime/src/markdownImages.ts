import {
  classifyMarkdownImageSource,
  normalizeMarkdownLinkDestination,
  splitMarkdownLinkSearchAndHash,
} from "@t3tools/shared/markdownLinks";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

export {
  classifyMarkdownImageSource,
  type MarkdownImageSource,
} from "@t3tools/shared/markdownLinks";

export function markdownImageSourceFragment(source: string): string {
  return splitMarkdownLinkSearchAndHash(normalizeMarkdownLinkDestination(source)).hash;
}

function comparisonFrame(value: string, cwd: string) {
  const source = classifyMarkdownImageSource(value, cwd);
  if (
    source._tag !== "WorkspaceFile" ||
    workspaceRelativeFilePath(source.path, cwd) === null ||
    mediaKindFromPath(source.path) !== "image"
  )
    return;
  return { path: source.path, ...(source.relative && { hostOnly: true as const }) };
}

export function workspaceComparison(
  text: string,
  cwd: string | null | undefined,
  readImages: (markdown: string) => readonly {
    href: string;
    alt: string | null;
    title: string | null;
  }[],
) {
  if (!cwd || text.length > 100_000) return;
  const pair =
    /\n!\[before\]\(([^()\s]+)(?: "[^"\r\n]+")?\)\s+!\[after\]\(([^()\s]+)(?: "[^"\r\n]+")?\)\s*$/i.exec(
      text,
    );
  if (!pair || !text.slice(0, pair.index).trim()) return;
  const before = comparisonFrame(pair[1]!, cwd);
  const after = comparisonFrame(pair[2]!, cwd);
  if (!before || !after || before.path === after.path) return;

  // A fenced example can end with the same two lines. Check the client’s parsed paragraphs.
  const images = readImages(text);
  if (
    images.length !== 2 ||
    images.some(
      (image, index) =>
        image.href !== pair[index + 1] ||
        image.alt?.toLowerCase() !== (index === 0 ? "before" : "after"),
    )
  )
    return;
  return { text: text.slice(0, pair.index).trimEnd(), cwd, frames: [before, after], images };
}
