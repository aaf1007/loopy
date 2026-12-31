import type { BriefEntry, BriefSource } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { AppMark } from "./AppMark";

export function BriefEntryPreview({
  source,
  entry,
  when,
  expand,
}: {
  source: BriefSource;
  entry: BriefEntry;
  when: ReactNode;
  expand?: ReactNode;
}) {
  const mail = source.kind === "mail";
  const [author, ...lines] = mail ? entry.excerpt.split("\n") : [];
  const summary = mail ? lines.join("\n") : entry.excerpt;
  return (
    <>
      <span className="messenger-note flex items-center gap-2.25">
        <AppMark app={mail ? "gmail" : "calendar"} size={16} />
        <span>
          <bdi>{author || source.account}</bdi> · {when}
        </span>
        {expand}
      </span>
      <strong dir="auto" className="mt-2.25 mb-0.75 block">
        {entry.title}
      </strong>
      {summary && (
        <span dir="auto" className="block text-(--chat-sub) whitespace-pre-line">
          {summary}
        </span>
      )}
    </>
  );
}
