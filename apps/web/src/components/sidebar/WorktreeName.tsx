import { MiddleTruncate } from "../ui/middle-truncate";

export function WorktreeName({ name }: { name: string }) {
  // With a descriptive suffix, clipping either end can hide the ticket entirely.
  const issue = /^(.*\/)?([a-z][a-z0-9]*-\d+)([-_.].+)$/i.exec(name);
  if (!issue) return <MiddleTruncate aria-hidden value={name} showTitle={false} />;
  const [, prefix, key, description] = issue;
  return (
    <span aria-hidden className="flex min-w-0 overflow-hidden whitespace-nowrap">
      {prefix && <span className="shrink-[999] truncate">{prefix}</span>}
      <span className="shrink-0">{key}</span>
      <span className="truncate">{description}</span>
    </span>
  );
}
