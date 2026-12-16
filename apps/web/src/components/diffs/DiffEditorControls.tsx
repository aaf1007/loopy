import { T, useGT } from "gt-react";
import { PencilIcon } from "lucide-react";
import { Button } from "../ui/button";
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
}: {
  path: string;
  mode: "file" | "diff" | null;
  onModeChange: (mode: "file" | "diff") => void;
  status: string;
  onClose: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-2 border-b border-border/60 px-2 py-1">
      <span className="min-w-0 flex-1 truncate font-mono text-xs">{path}</span>
      <span role="status" className="text-2xs text-muted-foreground">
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
