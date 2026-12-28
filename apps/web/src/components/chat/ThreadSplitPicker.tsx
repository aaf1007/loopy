import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isListedThreadLineage, type ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Columns2Icon } from "lucide-react";
import { useState } from "react";

import { ThreadLinkPicker } from "../ThreadLinkPicker";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { useSplitViews } from "./splitViews";
import { activeThreadSplitActions } from "./threadContextDrag";
import { paneTargetKey, threadPanes } from "./threadLayout";

export function ThreadSplitPicker({ source }: { source: ScopedThreadRef }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const inGroup = useSplitViews((state) => state.current !== null);
  if (inGroup) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="sm" variant="ghost-muted" />}>
        <Columns2Icon aria-hidden className="size-3.5" />
        {gt("Split", { $context: "open a second thread beside this one" })}
      </PopoverTrigger>
      <PopoverPopup align="end" width="md" padding="none">
        <SplitChoices source={source} close={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

function SplitChoices({ source, close }: { source: ScopedThreadRef; close: () => void }) {
  const gt = useGT();
  const groups = useSplitViews((state) => state.groups);
  const saved = new Set(
    groups.flatMap((group) => threadPanes(group.layout).map((pane) => paneTargetKey(pane.target))),
  );
  const { environmentId } = source;
  return (
    <ThreadLinkPicker
      environmentId={environmentId}
      pending={false}
      include={(thread) =>
        thread.id !== source.threadId &&
        !thread.bot?.home &&
        thread.deletedAt === null &&
        isListedThreadLineage(thread.lineage) &&
        !saved.has(scopedThreadKey(scopeThreadRef(environmentId, thread.id)))
      }
      onSelect={(threadId) => {
        close();
        const actions = activeThreadSplitActions(scopeThreadRef(environmentId, threadId));
        if (actions?.options.right) actions.split("right");
        else
          toastManager.add({
            type: "warning",
            title: gt("This thread can’t open beside the current chat."),
          });
      }}
    />
  );
}
