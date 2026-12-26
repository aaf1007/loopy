import { renderCodexDirectivesForCopy } from "@t3tools/shared/codexMarkdownDirectives";
import { replaceThreadLinks } from "@t3tools/shared/threadLinks";

/** A reply for another app: a thread link leaves only the title it shows, since nothing else opens it. */
export function replyShareText(markdown: string): string {
  return replaceThreadLinks(
    renderCodexDirectivesForCopy(markdown),
    (_link, label) => label?.trim() || undefined,
  );
}
