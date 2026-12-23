import { T, useGT } from "gt-react";
import { PencilIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";

export function EditDiffButton({ path, onClick }: { path: string; onClick: () => void }) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-micro"
            aria-label={gt("Edit {path}", { path })}
            onClick={onClick}
          />
        }
      >
        <PencilIcon />
      </TooltipTrigger>
      <TooltipPopup>{gt("Edit {path}", { path })}</TooltipPopup>
    </Tooltip>
  );
}

export function DiffEditorControls({
  path,
  mode,
  onModeChange,
  status,
  onClose,
  inHeader = false,
}: {
  path: string;
  mode: "file" | "diff" | null;
  onModeChange: (mode: "file" | "diff") => void;
  status: string;
  onClose: () => void;
  inHeader?: boolean;
}) {
  const gt = useGT();
  return (
    <div
      className={cn(
        "flex items-center gap-2",
        inHeader
          ? "min-w-0 flex-1 [-webkit-app-region:no-drag]"
          : "min-h-10 flex-wrap border-b border-border/60 px-2 py-1",
      )}
    >
      <span className="flex min-w-0 flex-1 font-mono text-xs">
        <MiddleTruncate value={path} />
      </span>
      <span role="status" className="shrink-0 text-2xs text-muted-foreground">
        {status}
      </span>
      {mode !== null && (
        <ToggleGroup
          value={[mode]}
          onValueChange={(values) => {
            const next = values[0];
            if (next === "file" || next === "diff") onModeChange(next);
          }}
        >
          <Toggle value="diff">
            <T>Diff</T>
          </Toggle>
          <Toggle value="file">
            <T>File</T>
          </Toggle>
        </ToggleGroup>
      )}
      <Button size="xs" variant="outline" onClick={onClose}>
        {mode === null ? gt("Back") : gt("Done")}
      </Button>
    </div>
  );
}
